// ai-agent.ts — Phase A: Unified Agent Orchestrator.
//
// Single NL command entry point that routes owner commands across the 3
// existing AI systems (customer-facing agent + internal assistant + AI
// Employees) + direct DB queries. Composes multi-system workflows when
// the owner gives a multiStep command (e.g. "today's sales + 3 customers
// who haven't bought in 30 days").
//
// The AI Copilot is an ADDITION to the existing 21 dashboard tabs. It does
// NOT replace them. Owners can NL-command across tabs OR still click tabs
// manually.
//
// Used by:
//   - src/app/api/v1/ai-copilot/route.ts (POST command)
//   - src/components/dashboard/tabs/ai-copilot-tab.tsx (via the API)
//
// Depends on:
//   - src/lib/ai-agent-router.ts (classifyOwnerIntent)
//   - src/lib/ai-copilot-service.ts (session/message/directive/persona)
//   - src/lib/internal-assistant-service.ts (processRequest — for rule/ticket)
//   - src/lib/ai-employee-agent-loop.ts (runAgentTick — for AI Employee actions)
//   - src/lib/ai-agent-loop.ts (processAgentMessage — for customer outreach drafts)
//   - src/lib/ai.ts (createChatWithRetry — for response generation)

import { db } from "./db"
import { classifyOwnerIntent, type OwnerIntent, type RouterResult } from "./ai-agent-router"
import {
  createSession,
  getSession,
  appendMessage,
  listMessages,
  buildOwnerContext,
  createOwnerDirective,
  createPersonaOverride,
  checkDirectiveBlock,
} from "./ai-copilot-service"
import { createChatWithRetry } from "./ai"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface AgentOrchestratorInput {
  tenantId: string
  userId: string
  command: string
  imageUrl?: string        // Phase D — image URL for multimodal input
  sessionId?: string
  conversationHistory?: { role: string; content: string }[]
  modality?: "text" | "voice" | "image"  // extended for Phase D
}

export interface PlanStep {
  step: number
  system: "direct_db" | "internal_assistant" | "ai_employee" | "customer_agent"
  action: string
  params: Record<string, any>
}

export interface ActionTaken {
  step: number
  system: string
  action: string
  params: Record<string, any>
  result: any
  durationMs: number
}

export interface AgentOrchestratorResult {
  response: string
  intent: string
  plan: PlanStep[]
  actionsTaken: ActionTaken[]
  reasoningTrace?: string
  sessionId: string
  messageId: string
  followUpSuggestions: string[]
}

// ─── Public API ─────────────────────────────────────────────────────────────

export async function processOwnerCommand(
  input: AgentOrchestratorInput
): Promise<AgentOrchestratorResult> {
  const { tenantId, userId, command, imageUrl, modality = imageUrl ? "image" : "text" } = input

  // 1. Load or create session
  let sessionId = input.sessionId
  if (!sessionId) {
    const newSession = await createSession(tenantId, userId)
    sessionId = newSession.id
  } else {
    const existing = await getSession(tenantId, sessionId)
    if (!existing) {
      // Session not found or doesn't belong to this tenant → create new
      const newSession = await createSession(tenantId, userId)
      sessionId = newSession.id
    }
  }

  // 2. Persist user message
  await appendMessage(sessionId, tenantId, "user", command, { modality, imageUrl: imageUrl || undefined } as any)

  // 3. Load conversation history for the router LLM call
  const history = await listMessages(tenantId, sessionId, 10)
  const convHistory = history
    .filter((m) => m.role !== "system")
    .slice(-8)
    .map((m) => ({ role: m.role, content: m.content }))

  // 4. Classify intent (may use fast regex first, then LLM fallback)
  const classification = await classifyOwnerIntent(tenantId, command, convHistory)

  // 5. Handle directive_set early (creates a rule, no other system needed)
  if (classification.intent === "directive_set") {
    return await handleDirectiveSet(tenantId, userId, sessionId, command, classification)
  }

  // 6. Handle needs_more_info early (ask clarifying question, no system calls)
  if (classification.intent === "needs_more_info" || classification.confidence < 0.5) {
    const question = classification.clarifyingQuestion || "Could you clarify what you'd like me to do?"
    const msg = await appendMessage(sessionId, tenantId, "assistant", question, {
      intent: "needs_more_info",
      reasoningTrace: "Intent classifier returned needs_more_info or low confidence.",
    })
    return {
      response: question,
      intent: "needs_more_info",
      plan: [],
      actionsTaken: [],
      reasoningTrace: "Intent classifier returned needs_more_info or low confidence.",
      sessionId,
      messageId: msg.id,
      followUpSuggestions: await getFollowUpSuggestions(tenantId, classification.intent),
    }
  }

  // 7. Build execution plan
  const plan = buildPlan(classification)

  // 8. Execute each step in order
  const actionsTaken: ActionTaken[] = []
  for (const step of plan) {
    const start = Date.now()
    try {
      const result = await executeStep(step, tenantId, userId, sessionId, classification)
      actionsTaken.push({
        step: step.step,
        system: step.system,
        action: step.action,
        params: step.params,
        result,
        durationMs: Date.now() - start,
      })
    } catch (err: any) {
      actionsTaken.push({
        step: step.step,
        system: step.system,
        action: step.action,
        params: step.params,
        result: { error: err?.message || "Step execution failed" },
        durationMs: Date.now() - start,
      })
    }
  }

  // 9. Check directives for blocking actions
  // If any executed action was a marketing_action/customer_outreach, check
  // if any active hard directive blocks it. If yes, prepend a warning to the response.
  let directiveWarning = ""
  for (const a of actionsTaken) {
    if (a.system === "internal_assistant" || a.system === "customer_agent") {
      const channel: "whatsapp" | "sms" | "asset_push" | "email" =
        a.params?.channel === "sms" ? "sms" :
        a.params?.channel === "asset_push" ? "asset_push" :
        a.params?.channel === "email" ? "email" : "whatsapp"
      const block = await checkDirectiveBlock(tenantId, {
        type: a.action === "draft_outreach" || a.action.includes("outreach") ? "customer_outreach" : "marketing_action",
        channel,
      })
      if (block) {
        directiveWarning = `⚠️ ${block.reason}\n\n`
        break
      }
    }
  }

  // 10. Generate the natural-language response via LLM
  const ownerContext = await buildOwnerContext(tenantId)
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { name: true, businessType: true } })
  const { responseText, reasoningTrace } = await generateResponse(
    command,
    actionsTaken,
    classification,
    tenant?.name || "your business",
    tenant?.businessType || "retail",
    ownerContext
  )

  const fullResponse = directiveWarning + responseText

  // 11. Generate follow-up suggestions
  const followUps = await getFollowUpSuggestions(tenantId, classification.intent)

  // 12. Persist assistant message
  const msg = await appendMessage(sessionId, tenantId, "assistant", fullResponse, {
    intent: classification.intent,
    plan,
    actionsTaken,
    reasoningTrace,
    followUpSuggestions: followUps,
  })

  return {
    response: fullResponse,
    intent: classification.intent,
    plan,
    actionsTaken,
    reasoningTrace,
    sessionId,
    messageId: msg.id,
    followUpSuggestions: followUps,
  }
}

// ─── Plan Builder ───────────────────────────────────────────────────────────

function buildPlan(classification: RouterResult): PlanStep[] {
  const steps: PlanStep[] = []

  // Handle multiStep commands first
  if (classification.multiStep && classification.multiStep.length > 1) {
    // Each sub-intent gets its own step
    classification.multiStep.forEach((intent, i) => {
      steps.push(...buildStepsForIntent(intent, classification.params.subSteps?.[i] || "", classification.params, i + 1))
    })
    return steps
  }

  return buildStepsForIntent(classification.intent, "", classification.params)
}

function buildStepsForIntent(
  intent: OwnerIntent,
  subCommand: string,
  params: any,
  startStep = 1
): PlanStep[] {
  const steps: PlanStep[] = []
  let step = startStep

  switch (intent) {
    case "sales_query":
      steps.push({
        step: step++,
        system: "direct_db",
        action: "querySales",
        params: { timeRange: params.timeRange || "today", limit: params.limit || 5, isCompare: params.isCompare },
      })
      break
    case "customer_query":
      steps.push({
        step: step++,
        system: "direct_db",
        action: "queryCustomers",
        params: {
          filter: params.filter || "top_by_ltv",
          days: params.days,
          limit: params.limit || 5,
          tier: params.tier,
        },
      })
      break
    case "inventory_query":
      steps.push({
        step: step++,
        system: "direct_db",
        action: "queryInventory",
        params: {
          filter: params.filter || "low_stock",
          category: params.category,
          daysAhead: params.daysAhead || 30,
        },
      })
      break
    case "ticket_action":
      steps.push({
        step: step++,
        system: "internal_assistant",
        action: params.action === "audit" ? "audit_tickets" : "create_ticket",
        params: params.action === "audit"
          ? { filter: params.filter || "all" }
          : { ticketText: params.ticketText || subCommand, conversationId: "most_recent" },
      })
      break
    case "rule_action":
      steps.push({
        step: step++,
        system: "internal_assistant",
        action: params.action === "build" ? "build_rule" :
                params.action === "edit" ? "edit_rule" :
                params.action === "activate" ? "activate_rule" :
                params.action === "pause" ? "pause_rule" :
                "delete_rule",
        params: params.action === "build"
          ? { ruleText: params.ruleText || subCommand }
          : { ruleName: params.ruleName },
      })
      break
    case "ai_employee_action":
      steps.push({
        step: step++,
        system: "ai_employee",
        action: params.action || "tick_now",
        params: { roleId: params.roleId },
      })
      break
    case "marketing_action":
      steps.push({
        step: step++,
        system: "internal_assistant",
        action: "create_promotion",
        params: { type: params.action || "whatsapp_broadcast", theme: params.theme, targetSegment: params.targetSegment },
      })
      break
    case "order_action":
      steps.push({
        step: step++,
        system: "internal_assistant",
        action: params.action === "invoice" ? "create_invoice" : "create_purchase_order",
        params: { supplierName: params.supplierName, customerName: params.customerName, items: params.items },
      })
      break
    case "customer_outreach":
      steps.push({
        step: step++,
        system: "customer_agent",
        action: "draft_outreach",
        params: {
          customerName: params.customerName,
          days: params.days || 30,
          limit: params.limit || 5,
          channel: params.channel || "whatsapp",
        },
      })
      break
    case "report_request":
      steps.push({
        step: step++,
        system: "direct_db",
        action: "queryReports",
        params: { period: params.period || "weekly", type: params.type || "general" },
      })
      break
    case "directive_set":
      // Handled separately (early return) — no plan steps needed
      break
    case "needs_more_info":
      // Handled separately (early return) — no plan steps needed
      break
  }

  return steps
}

// ─── Step Executor ──────────────────────────────────────────────────────────

async function executeStep(
  step: PlanStep,
  tenantId: string,
  userId: string,
  sessionId: string,
  classification: RouterResult
): Promise<any> {
  switch (step.system) {
    case "direct_db":
      return await executeDirectDB(step.action, tenantId, step.params)
    case "internal_assistant":
      return await executeInternalAssistant(tenantId, userId, step.action, step.params, sessionId)
    case "ai_employee":
      return await executeAiEmployee(tenantId, step.action, step.params)
    case "customer_agent":
      return await executeCustomerAgent(tenantId, step.action, step.params, classification)
    default:
      return { error: `Unknown system: ${step.system}` }
  }
}

// ─── Direct DB query helpers (6 functions) ──────────────────────────────────

async function executeDirectDB(action: string, tenantId: string, params: any): Promise<any> {
  switch (action) {
    case "querySales": return await querySales(tenantId, params)
    case "queryCustomers": return await queryCustomers(tenantId, params)
    case "queryInventory": return await queryInventory(tenantId, params)
    case "queryTickets": return await queryTickets(tenantId, params)
    case "queryAiEmployeeLogs": return await queryAiEmployeeLogs(tenantId, params)
    case "queryReports": return await queryReports(tenantId, params)
    default: return { error: `Unknown direct_db action: ${action}` }
  }
}

// 1. querySales — sales/revenue data from UniversalInvoice + OrderEvent
async function querySales(
  tenantId: string,
  params: { timeRange?: string; limit?: number; isCompare?: boolean }
): Promise<any> {
  const timeRange = params.timeRange || "today"
  const limit = params.limit || 5
  const { from, to } = getTimeRangeBounds(timeRange)

  // Get paid invoices in the time range
  const invoices = await db.universalInvoice.findMany({
    where: {
      tenantId,
      kind: "invoice",
      status: { in: ["paid", "partial", "sent", "viewed"] },
      issuedAt: { gte: from, lte: to },
    },
    select: {
      id: true,
      invoiceNumber: true,
      grandTotal: true,
      paidAmount: true,
      issuedAt: true,
      items: { select: { name: true, quantity: true, totalAmount: true } },
    },
    orderBy: { issuedAt: "desc" },
  })

  // Also include OrderEvent (kirana POS sales — may not all be in UniversalInvoice)
  const orderEvents = await db.orderEvent.findMany({
    where: {
      tenantId,
      status: "completed",
      createdAt: { gte: from, lte: to },
    },
    select: {
      id: true,
      invoiceNumber: true,
      totalAmount: true,
      createdAt: true,
      items: true,
      channel: true,
    },
    orderBy: { createdAt: "desc" },
  })

  // Combine: prefer UniversalInvoice (deduped by invoiceNumber)
  const seenInvoiceNumbers = new Set<string>()
  const allSales: { invoiceNumber: string; total: number; date: Date; items: any[]; channel?: string }[] = []
  for (const inv of invoices) {
    if (!seenInvoiceNumbers.has(inv.invoiceNumber)) {
      seenInvoiceNumbers.add(inv.invoiceNumber)
      allSales.push({
        invoiceNumber: inv.invoiceNumber,
        total: inv.grandTotal,
        date: inv.issuedAt,
        items: inv.items.map((i) => ({ name: i.name, qty: i.quantity, total: i.totalAmount })),
      })
    }
  }
  for (const oe of orderEvents) {
    if (oe.invoiceNumber && !seenInvoiceNumbers.has(oe.invoiceNumber)) {
      seenInvoiceNumbers.add(oe.invoiceNumber)
      allSales.push({
        invoiceNumber: oe.invoiceNumber,
        total: oe.totalAmount,
        date: oe.createdAt,
        items: safeParse(oe.items, []),
        channel: oe.channel,
      })
    } else if (!oe.invoiceNumber) {
      allSales.push({
        invoiceNumber: `(OrderEvent ${oe.id.slice(-6)})`,
        total: oe.totalAmount,
        date: oe.createdAt,
        items: safeParse(oe.items, []),
        channel: oe.channel,
      })
    }
  }

  const totalRevenue = allSales.reduce((sum, s) => sum + s.total, 0)
  const count = allSales.length

  // Top products by line item totals
  const productMap = new Map<string, { name: string; qty: number; revenue: number }>()
  for (const sale of allSales) {
    for (const item of sale.items) {
      const name = item.name || "Unknown"
      const qty = Number(item.qty || item.quantity || 0)
      const lineTotal = Number(item.total || item.lineTotal || 0)
      const existing = productMap.get(name) || { name, qty: 0, revenue: 0 }
      existing.qty += qty
      existing.revenue += lineTotal
      productMap.set(name, existing)
    }
  }
  const topProducts = Array.from(productMap.values())
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, limit)

  // By hour (for "today" range)
  const byHour: { hour: number; revenue: number }[] = []
  if (timeRange === "today" || timeRange === "yesterday") {
    for (let h = 0; h < 24; h++) byHour.push({ hour: h, revenue: 0 })
    for (const s of allSales) {
      const hour = new Date(s.date).getHours()
      byHour[hour].revenue += s.total
    }
  }

  // By channel
  const channelMap = new Map<string, number>()
  for (const s of allSales) {
    const ch = s.channel || "pos"
    channelMap.set(ch, (channelMap.get(ch) || 0) + s.total)
  }
  const byChannel = Array.from(channelMap.entries()).map(([channel, revenue]) => ({ channel, revenue }))

  // Comparison (this month vs last month)
  let comparison: any = undefined
  if (params.isCompare) {
    const thisRange = getTimeRangeBounds("this_month")
    const lastRange = getTimeRangeBounds("last_month")
    const [thisMonth, lastMonth] = await Promise.all([
      db.universalInvoice.aggregate({
        where: { tenantId, kind: "invoice", issuedAt: { gte: thisRange.from, lte: thisRange.to }, status: { in: ["paid", "partial", "sent", "viewed"] } },
        _sum: { grandTotal: true },
      }),
      db.universalInvoice.aggregate({
        where: { tenantId, kind: "invoice", issuedAt: { gte: lastRange.from, lte: lastRange.to }, status: { in: ["paid", "partial", "sent", "viewed"] } },
        _sum: { grandTotal: true },
      }),
    ])
    const thisTotal = thisMonth._sum.grandTotal || 0
    const lastTotal = lastMonth._sum.grandTotal || 0
    const diffPct = lastTotal > 0 ? ((thisTotal - lastTotal) / lastTotal) * 100 : 0
    comparison = { thisMonth: thisTotal, lastMonth: lastTotal, diffPct }
  }

  return {
    timeRange,
    totalRevenue,
    count,
    topProducts,
    byHour: byHour.length > 0 ? byHour : undefined,
    byChannel,
    comparison,
  }
}

// 2. queryCustomers — customer data from Customer + OrderEvent
async function queryCustomers(
  tenantId: string,
  params: { filter?: string; days?: number; limit?: number; tier?: string }
): Promise<any> {
  const filter = params.filter || "top_by_ltv"
  const limit = params.limit || 5
  const days = params.days || 30

  if (filter === "top_by_ltv") {
    const customers = await db.customer.findMany({
      where: { tenantId, lifetimeValue: { gt: 0 } },
      orderBy: { lifetimeValue: "desc" },
      take: limit,
      select: {
        id: true, name: true, phone: true, lifetimeValue: true,
        totalOrders: true, lastOrderAt: true, loyaltyTier: true, segment: true,
      },
    })
    return {
      filter,
      customers: customers.map((c) => ({
        id: c.id,
        name: c.name || "Unknown",
        phone: c.phone,
        ltv: c.lifetimeValue,
        totalOrders: c.totalOrders,
        lastPurchaseDate: c.lastOrderAt,
        tier: c.loyaltyTier || "Bronze",
        segment: c.segment,
      })),
    }
  }

  if (filter === "no_purchase_days") {
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    const customers = await db.customer.findMany({
      where: {
        tenantId,
        totalOrders: { gt: 0 },
        OR: [
          { lastOrderAt: { lt: cutoff } },
          { lastOrderAt: null, lastVisitAt: { lt: cutoff } },
        ],
      },
      orderBy: { lifetimeValue: "desc" },
      take: limit,
      select: {
        id: true, name: true, phone: true, lifetimeValue: true,
        totalOrders: true, lastOrderAt: true, lastVisitAt: true,
        loyaltyTier: true, segment: true,
      },
    })
    return {
      filter,
      daysThreshold: days,
      customers: customers.map((c) => ({
        id: c.id,
        name: c.name || "Unknown",
        phone: c.phone,
        ltv: c.lifetimeValue,
        totalOrders: c.totalOrders,
        lastPurchaseDate: c.lastOrderAt || c.lastVisitAt,
        tier: c.loyaltyTier || "Bronze",
        daysSinceLastPurchase: c.lastOrderAt || c.lastVisitAt
          ? Math.floor((Date.now() - (c.lastOrderAt || c.lastVisitAt)!.getTime()) / (24 * 60 * 60 * 1000))
          : 0,
      })),
    }
  }

  if (filter === "by_tier" && params.tier) {
    const customers = await db.customer.findMany({
      where: { tenantId, loyaltyTier: { equals: params.tier.toLowerCase() } },
      orderBy: { lifetimeValue: "desc" },
      take: limit,
      select: {
        id: true, name: true, phone: true, lifetimeValue: true,
        totalOrders: true, lastOrderAt: true, loyaltyTier: true,
      },
    })
    return {
      filter,
      tier: params.tier,
      customers: customers.map((c) => ({
        id: c.id, name: c.name || "Unknown", phone: c.phone, ltv: c.lifetimeValue,
        totalOrders: c.totalOrders, lastPurchaseDate: c.lastOrderAt, tier: c.loyaltyTier,
      })),
    }
  }

  // All customers (default)
  const customers = await db.customer.findMany({
    where: { tenantId },
    orderBy: { lifetimeValue: "desc" },
    take: limit,
    select: {
      id: true, name: true, phone: true, lifetimeValue: true,
      totalOrders: true, lastOrderAt: true, loyaltyTier: true, segment: true,
    },
  })
  return {
    filter: "all",
    customers: customers.map((c) => ({
      id: c.id, name: c.name || "Unknown", phone: c.phone, ltv: c.lifetimeValue,
      totalOrders: c.totalOrders, lastPurchaseDate: c.lastOrderAt, tier: c.loyaltyTier || "Bronze", segment: c.segment,
    })),
  }
}

// 3. queryInventory — inventory data across business types
async function queryInventory(
  tenantId: string,
  params: { filter?: string; category?: string; daysAhead?: number }
): Promise<any> {
  const filter = params.filter || "low_stock"
  const daysAhead = params.daysAhead || 30

  // Universal InventoryItem (covers kirana/retail/electronics/restaurant/medical)
  const where: any = { tenantId, isActive: true }
  if (params.category) where.category = { contains: params.category }

  if (filter === "low_stock") {
    // SQLite doesn't support field comparison in WHERE; fetch + filter in JS
    const items = await db.inventoryItem.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, name: true, category: true, quantityInStock: true, lowStockThreshold: true, unitPrice: true, isAvailable: true },
      take: 200,
    })
    const lowStock = items
      .filter((i) => i.quantityInStock <= (i.lowStockThreshold || 5))
      .sort((a, b) => a.quantityInStock - b.quantityInStock)
      .slice(0, 20)
      .map((i) => ({
        id: i.id, name: i.name, category: i.category, stock: i.quantityInStock,
        reorderLevel: i.lowStockThreshold || 5, price: i.unitPrice, available: i.isAvailable,
      }))
    return { filter, items: lowStock }
  }

  if (filter === "expiring") {
    // Check MedBatch for expiry (pharmacy)
    const cutoff = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000)
    const batches = await db.medBatch.findMany({
      where: { tenantId, expiryDate: { lte: cutoff } },
      select: { id: true, batchNo: true, expiryDate: true, quantityReceived: true, quantityRemaining: true, drug: { select: { name: true } } },
      orderBy: { expiryDate: "asc" },
      take: 20,
    })
    const items = batches.map((b) => ({
      id: b.id, name: b.drug?.name || "Unknown drug", batchNo: b.batchNo,
      expiryDate: b.expiryDate, stock: b.quantityRemaining,
      daysToExpiry: Math.ceil((b.expiryDate.getTime() - Date.now()) / (24 * 60 * 60 * 1000)),
    }))
    return { filter, daysAhead, items }
  }

  if (filter === "reorder_needed") {
    const items = await db.inventoryItem.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, name: true, category: true, quantityInStock: true, lowStockThreshold: true, unitPrice: true },
      take: 200,
    })
    const reorderNeeded = items
      .filter((i) => i.quantityInStock <= (i.lowStockThreshold || 5))
      .sort((a, b) => a.quantityInStock - b.quantityInStock)
      .slice(0, 20)
      .map((i) => ({
        id: i.id, name: i.name, category: i.category, stock: i.quantityInStock,
        reorderLevel: i.lowStockThreshold || 5, price: i.unitPrice,
        reorderQty: Math.max((i.lowStockThreshold || 10) * 2 - i.quantityInStock, 5),
      }))
    return { filter, items: reorderNeeded }
  }

  // Default: all
  const items = await db.inventoryItem.findMany({
    where,
    select: { id: true, name: true, category: true, quantityInStock: true, lowStockThreshold: true, unitPrice: true, isAvailable: true },
    take: 50,
  })
  return {
    filter: "all",
    items: items.map((i) => ({
      id: i.id, name: i.name, category: i.category, stock: i.quantityInStock,
      reorderLevel: i.lowStockThreshold || 5, price: i.unitPrice, available: i.isAvailable,
    })),
  }
}

// 4. queryTickets — ticket data for the dashboard
async function queryTickets(
  tenantId: string,
  params: { filter?: string; daysStale?: number }
): Promise<any> {
  const filter = params.filter || "all"

  if (filter === "stale") {
    const staleDays = params.daysStale || 3
    const cutoff = new Date(Date.now() - staleDays * 24 * 60 * 60 * 1000)
    const tickets = await db.ticket.findMany({
      where: { tenantId, status: "open", lastUpdatedAt: { lt: cutoff } },
      select: { id: true, ticketNumber: true, title: true, status: true, priority: true, lastUpdatedAt: true, assignedTo: true, openedAt: true },
      orderBy: { lastUpdatedAt: "asc" },
      take: 20,
    })
    return { filter, staleDays, tickets }
  }

  if (filter === "unassigned") {
    const tickets = await db.ticket.findMany({
      where: { tenantId, status: "open", assignedTo: null },
      select: { id: true, ticketNumber: true, title: true, status: true, priority: true, openedAt: true },
      orderBy: { openedAt: "asc" },
      take: 20,
    })
    return { filter, tickets }
  }

  if (filter === "duplicates") {
    // Find tickets with similar titles (basic heuristic)
    const tickets = await db.ticket.findMany({
      where: { tenantId, status: "open" },
      select: { id: true, ticketNumber: true, title: true, status: true, priority: true, openedAt: true },
      take: 50,
    })
    const byTitle = new Map<string, any[]>()
    for (const t of tickets) {
      const key = t.title.toLowerCase().split(" ").slice(0, 3).join(" ")
      if (!byTitle.has(key)) byTitle.set(key, [])
      byTitle.get(key)!.push(t)
    }
    const duplicates = Array.from(byTitle.values()).filter((group) => group.length > 1)
    return { filter, duplicates }
  }

  // Default: open
  const tickets = await db.ticket.findMany({
    where: { tenantId, status: "open" },
    select: { id: true, ticketNumber: true, title: true, status: true, priority: true, assignedTo: true, openedAt: true, lastUpdatedAt: true },
    orderBy: { openedAt: "desc" },
    take: 20,
  })
  return { filter, tickets }
}

// 5. queryAiEmployeeLogs — recent AI Employee actions + proposals
async function queryAiEmployeeLogs(
  tenantId: string,
  params: { roleId?: string; dateRange?: string }
): Promise<any> {
  const where: any = { tenantId }
  if (params.roleId) {
    const fullRoleId = params.roleId.startsWith("R") && !params.roleId.includes("_")
      ? `${params.roleId}_${getRoleSuffix(params.roleId)}`
      : params.roleId
    where.roleId = fullRoleId
  }
  const dateRange = params.dateRange || "today"
  const { from, to } = getTimeRangeBounds(dateRange)
  where.createdAt = { gte: from, lte: to }

  const [actions, proposals] = await Promise.all([
    db.aiActionLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { id: true, roleId: true, actionType: true, result: true, reasoningTrace: true, behaviorMode: true, createdAt: true },
    }),
    db.aiActionProposal.findMany({
      where: { tenantId, ...(params.roleId ? { roleId: params.roleId } : {}) },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, roleId: true, actionType: true, status: true, summary: true, createdAt: true },
    }),
  ])
  return {
    roleId: params.roleId,
    dateRange,
    actions: actions.map((a) => ({
      id: a.id, roleId: a.roleId, action: a.actionType, summary: a.result,
      reasoningTrace: a.reasoningTrace, behaviorMode: a.behaviorMode, timestamp: a.createdAt,
    })),
    proposals: proposals.map((p) => ({
      id: p.id, roleId: p.roleId, action: p.actionType, status: p.status, summary: p.summary, timestamp: p.createdAt,
    })),
  }
}

// 6. queryReports — generate plain-English weekly/monthly/tax reports
async function queryReports(
  tenantId: string,
  params: { period?: string; type?: string }
): Promise<any> {
  const period = params.period || "weekly"
  const type = params.type || "general"

  // Re-use querySales for the time range
  const timeRange = period === "monthly" ? "this_month" : "this_week"
  const sales = await querySales(tenantId, { timeRange })
  const topCustomers = await queryCustomers(tenantId, { filter: "top_by_ltv", limit: 5 })
  const lowStock = await queryInventory(tenantId, { filter: "low_stock" })

  // GST summary (if tax report)
  let gstSummary: any = undefined
  if (type === "tax_summary") {
    const { from, to } = getTimeRangeBounds(timeRange)
    const invoices = await db.universalInvoice.findMany({
      where: { tenantId, kind: "invoice", issuedAt: { gte: from, lte: to }, status: { in: ["paid", "partial", "sent", "viewed"] } },
      select: { cgstAmount: true, sgstAmount: true, igstAmount: true, grandTotal: true, totalTaxable: true },
    })
    gstSummary = invoices.reduce(
      (acc, inv) => ({
        cgst: acc.cgst + (inv.cgstAmount || 0),
        sgst: acc.sgst + (inv.sgstAmount || 0),
        igst: acc.igst + (inv.igstAmount || 0),
        taxable: acc.taxable + (inv.totalTaxable || 0),
        grandTotal: acc.grandTotal + (inv.grandTotal || 0),
        count: acc.count + 1,
      }),
      { cgst: 0, sgst: 0, igst: 0, taxable: 0, grandTotal: 0, count: 0 }
    )
  }

  return {
    period,
    type,
    revenue: sales.totalRevenue,
    salesCount: sales.count,
    topProducts: sales.topProducts,
    topCustomers: topCustomers.customers.slice(0, 5),
    lowStockItems: lowStock.items,
    byChannel: sales.byChannel,
    gstSummary,
  }
}

// ─── Internal Assistant bridge ──────────────────────────────────────────────

async function executeInternalAssistant(
  tenantId: string,
  userId: string,
  action: string,
  params: any,
  sessionId: string  // This is the AICopilotSession ID — NOT the InternalAssistantSession ID
): Promise<any> {
  try {
    const { processRequest } = await import("./internal-assistant-service")
    // Translate copilot action → internal-assistant intent
    const intentMap: Record<string, string> = {
      build_rule: "build_rule",
      edit_rule: "edit_rule",
      activate_rule: "activate_rule",
      pause_rule: "pause_rule",
      delete_rule: "delete_rule",
      create_ticket: "create_ticket",
      audit_tickets: "audit_tickets",
      create_promotion: "answer",  // fall through to LLM with prompt
      create_invoice: "answer",
      create_purchase_order: "answer",
    }
    // Build a synthetic command that triggers the right intent
    const syntheticCommand = buildSyntheticCommand(action, params)
    // CRITICAL FIX: Do NOT pass the AICopilotSession ID to the internal assistant.
    // The internal-assistant-service's processRequest() expects an InternalAssistantSession ID,
    // NOT an AICopilotSession ID. Passing the wrong ID causes "Session not found" error.
    // Instead, pass undefined → processRequest will create a new InternalAssistantSession.
    const result = await processRequest(tenantId, userId, syntheticCommand, undefined)
    return {
      action,
      intent: result.intent,
      response: result.response,
      actionResult: result.actionResult,
    }
  } catch (err: any) {
    return { error: `Internal assistant failed: ${err?.message || err}` }
  }
}

function buildSyntheticCommand(action: string, params: any): string {
  switch (action) {
    case "build_rule": return `Build a rule: ${params.ruleText}`
    case "edit_rule": return `Edit the rule named ${params.ruleName}: ${params.changes || "general edits"}`
    case "activate_rule": return `Activate the rule named ${params.ruleName}`
    case "pause_rule": return `Pause the rule named ${params.ruleName}`
    case "delete_rule": return `Delete the rule named ${params.ruleName}`
    case "create_ticket": return `Create a ticket on the most recent conversation: ${params.ticketText || "Customer follow-up"}`
    case "audit_tickets": return `Audit tickets: ${params.filter || "all"}`
    case "create_promotion": return `Create a ${params.type || "broadcast"} ${params.theme ? `for ${params.theme} ` : ""}targeting ${params.targetSegment || "all buyers"}`
    case "create_invoice": return `Create an invoice for ${params.customerName || "the customer"}`
    case "create_purchase_order": return `Create a purchase order for ${params.supplierName || "the supplier"}`
    default: return action
  }
}

// ─── AI Employee bridge ─────────────────────────────────────────────────────

async function executeAiEmployee(
  tenantId: string,
  action: string,
  params: any
): Promise<any> {
  try {
    const { runAgentTick } = await import("./ai-employee-agent-loop")
    const roleId = params.roleId
    if (action === "tick_now") {
      // Map "R3" → "R3_accountant"
      const fullRoleId = roleId.startsWith("R") && !roleId.includes("_")
        ? `${roleId}_${getRoleSuffix(roleId)}`
        : roleId
      const tickResult = await runAgentTick(tenantId, fullRoleId)

      // ─── Feature 10: Format R7 tick result as a readable briefing ──────
      if (fullRoleId.startsWith("R7") || roleId === "R7") {
        const briefingTasks = tickResult.reasoningTrace?.tasks || []
        const briefingLines: string[] = []
        for (const task of briefingTasks) {
          if (task.name === "daily_briefing" && task.summary) {
            briefingLines.push(`📊 ${task.summary}`)
          }
          if (task.name === "include_pending_proactive_actions" && task.summary) {
            briefingLines.push(`📋 ${task.summary}`)
          }
          if (task.name === "detect_inquiry_spikes" && task.fired > 0) {
            briefingLines.push(`📈 ${task.fired} inquiry spike(s) detected`)
          }
          if (task.name === "detect_winback_candidates" && task.fired > 0) {
            briefingLines.push(`👋 ${task.fired} win-back candidate(s) found`)
          }
        }
        if (briefingLines.length > 0) {
          return {
            action: "tick_now",
            roleId: fullRoleId,
            tickResult: {
              roleId: tickResult.roleId,
              roleName: tickResult.roleName,
              actionsExecuted: tickResult.actionsExecuted,
              proposalsCreated: tickResult.proposalsCreated,
              eventsEmitted: tickResult.eventsEmitted,
              errors: tickResult.errors,
              duration: tickResult.duration,
            },
            briefing: briefingLines.join("\n"),
          }
        }
      }

      return {
        action: "tick_now",
        roleId: fullRoleId,
        tickResult: {
          roleId: tickResult.roleId,
          roleName: tickResult.roleName,
          actionsExecuted: tickResult.actionsExecuted,
          proposalsCreated: tickResult.proposalsCreated,
          eventsEmitted: tickResult.eventsEmitted,
          errors: tickResult.errors,
          duration: tickResult.duration,
        },
      }
    }
    if (action === "log_query") {
      // Re-use queryAiEmployeeLogs for "what did RX do today"
      return await queryAiEmployeeLogs(tenantId, { roleId, dateRange: "today" })
    }
    if (action === "activate") {
      // Toggle the AI Employee role active
      const fullRoleId = roleId.startsWith("R") && !roleId.includes("_")
        ? `${roleId}_${getRoleSuffix(roleId)}`
        : roleId
      const existing = await db.aiEmployeeRoleConfig.findFirst({
        where: { tenantId, roleId: fullRoleId },
      })
      if (existing) {
        await db.aiEmployeeRoleConfig.update({ where: { id: existing.id }, data: { isActive: true } })
      } else {
        await db.aiEmployeeRoleConfig.create({
          data: {
            tenantId,
            roleId: fullRoleId,
            roleName: getRoleName(roleId),
            isActive: true,
            autonomyTier: 0,
            monthlyFee: 0,
            config: "{}",
          },
        })
      }
      return { action: "activate", roleId: fullRoleId, activated: true }
    }
    return { error: `Unknown ai_employee action: ${action}` }
  } catch (err: any) {
    return { error: `AI Employee execution failed: ${err?.message || err}` }
  }
}

function getRoleSuffix(roleId: string): string {
  const map: Record<string, string> = {
    R1: "receptionist",
    R2: "sales_associate",
    R3: "accountant",
    R4: "marketing_manager",
    R5: "operations_manager",
    R6: "customer_support",
    R7: "personal_assistant",
  }
  return map[roleId] || "receptionist"
}

function getRoleName(roleId: string): string {
  const map: Record<string, string> = {
    R1: "Receptionist",
    R2: "Salesperson",
    R3: "Customer Service",
    R4: "Marketer",
    R5: "Inventory Manager",
    R6: "Back-Office Assistant",
    R7: "Personal Assistant to Owner",
  }
  return map[roleId] || "Unknown"
}

// ─── Customer Agent bridge (for outreach drafts) ───────────────────────────

async function executeCustomerAgent(
  tenantId: string,
  action: string,
  params: any,
  classification: RouterResult
): Promise<any> {
  if (action === "draft_outreach") {
    // Look up the customer(s) by name or filter
    let customers: any[] = []
    if (params.customerName) {
      // Find by name (fuzzy)
      const all = await db.customer.findMany({
        where: { tenantId, totalOrders: { gt: 0 } },
        select: { id: true, name: true, phone: true, lastOrderAt: true, lifetimeValue: true, loyaltyTier: true },
        take: 200,
      })
      const lower = params.customerName.toLowerCase()
      customers = all.filter((c) => (c.name || "").toLowerCase().includes(lower)).slice(0, 1)
    } else {
      // Filter by no_purchase_days
      const cutoff = new Date(Date.now() - (params.days || 30) * 24 * 60 * 60 * 1000)
      customers = await db.customer.findMany({
        where: { tenantId, totalOrders: { gt: 0 }, OR: [{ lastOrderAt: { lt: cutoff } }, { lastOrderAt: null, lastVisitAt: { lt: cutoff } }] },
        orderBy: { lifetimeValue: "desc" },
        take: params.limit || 5,
        select: { id: true, name: true, phone: true, lastOrderAt: true, lifetimeValue: true, loyaltyTier: true },
      })
    }

    // Generate a draft message for each customer via LLM
    const drafts = []
    for (const c of customers) {
      const daysSince = c.lastOrderAt
        ? Math.floor((Date.now() - c.lastOrderAt.getTime()) / (24 * 60 * 60 * 1000))
        : 0
      const draftMessage = await generateOutreachDraft(c, daysSince, params.channel || "whatsapp")
      drafts.push({
        customerId: c.id,
        customerName: c.name || "Customer",
        customerPhone: c.phone,
        daysSinceLastPurchase: daysSince,
        channel: params.channel || "whatsapp",
        draftMessage,
      })
    }
    return { action: "draft_outreach", drafts }
  }
  return { error: `Unknown customer_agent action: ${action}` }
}

async function generateOutreachDraft(
  customer: { name: string | null; phone: string | null; lifetimeValue: number; loyaltyTier: string | null },
  daysSince: number,
  channel: string
): Promise<string> {
  const name = customer.name || "there"
  const tier = customer.loyaltyTier || "Bronze"
  const systemPrompt = `You are an outreach message drafter for an Indian small business. Draft a short ${channel} message to win back a customer. The message should:
- Greet by name
- Acknowledge they haven't visited in ${daysSince} days
- Offer a personalized incentive (e.g. 15% off, free service, free gift)
- Be warm + Indian-culturally appropriate (use Ji/Namaste naturally)
- Be under 100 characters (for SMS) or 250 characters (for WhatsApp)
- Not use markdown
- End with a clear CTA (reply YES to claim)`

  try {
    const completion = await createChatWithRetry({
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: `Customer: ${name}, tier: ${tier}, LTV: ₹${customer.lifetimeValue.toFixed(0)}, last purchase: ${daysSince} days ago` },
      ],
      temperature: 0.7,
      max_tokens: 200,
      thinking: { type: "disabled" },
    })
    return completion.choices?.[0]?.message?.content?.trim() || `Hi ${name}, it's been a while! Here's 15% off your next visit. Reply YES to claim. Valid till Friday. 🙏`
  } catch (err: any) {
    return `Hi ${name}, it's been a while! Here's 15% off your next visit. Reply YES to claim. Valid till Friday. 🙏`
  }
}

// ─── Directive Set Handler (early return path) ──────────────────────────────

async function handleDirectiveSet(
  tenantId: string,
  userId: string,
  sessionId: string,
  command: string,
  classification: RouterResult
): Promise<AgentOrchestratorResult> {
  const isPersona = classification.params.category === "tone" ||
                    classification.params.category === "language" ||
                    classification.params.category === "formality" ||
                    classification.params.category === "formatting"
  let created: any
  if (isPersona) {
    created = await createPersonaOverride(tenantId, userId, classification.params.directive, classification.params.category, sessionId)
  } else {
    created = await createOwnerDirective(
      tenantId,
      userId,
      classification.params.directive,
      classification.params.category,
      classification.params.isHardLimit,
      classification.params.rule,
      sessionId
    )
  }
  const responseText = isPersona
    ? `Got it — I'll adjust my style. Added persona override: "${classification.params.directive}". Future responses will follow this.`
    : `Got it — I'll always follow this rule. Added ${classification.params.isHardLimit ? "HARD" : "soft"} directive: "${classification.params.directive}". I'll refuse any action that violates it.`

  const msg = await appendMessage(sessionId, tenantId, "assistant", responseText, {
    intent: "directive_set",
    plan: [{ step: 1, system: "direct_db", action: isPersona ? "create_persona" : "create_directive", params: classification.params }],
    actionsTaken: [{ step: 1, system: "direct_db", action: isPersona ? "create_persona" : "create_directive", params: classification.params, result: created, durationMs: 0 }],
    reasoningTrace: `Directive classifier triggered. Category: ${classification.params.category}. IsHardLimit: ${classification.params.isHardLimit}.`,
  })

  return {
    response: responseText,
    intent: "directive_set",
    plan: [{ step: 1, system: "direct_db", action: isPersona ? "create_persona" : "create_directive", params: classification.params }],
    actionsTaken: [{ step: 1, system: "direct_db", action: isPersona ? "create_persona" : "create_directive", params: classification.params, result: created, durationMs: 0 }],
    reasoningTrace: `Directive classifier triggered. Category: ${classification.params.category}.`,
    sessionId,
    messageId: msg.id,
    followUpSuggestions: ["Today's sales", "Top 3 customers", "Add another directive"],
  }
}

// ─── Response Generator ─────────────────────────────────────────────────────

async function generateResponse(
  command: string,
  actionsTaken: ActionTaken[],
  classification: RouterResult,
  businessName: string,
  businessType: string,
  ownerContext: string
): Promise<{ responseText: string; reasoningTrace: string }> {
  // Build a compact summary of action results for the LLM
  const actionSummaries = actionsTaken.map((a) => {
    const r = a.result
    if (r?.error) return `Step ${a.step} (${a.system}.${a.action}): ERROR — ${r.error}`
    if (a.action === "querySales") {
      return `Step ${a.step} (sales): totalRevenue=₹${r.totalRevenue?.toFixed(0) || 0}, count=${r.count}, topProducts=${r.topProducts?.map((p: any) => `${p.name}(${p.qty}x,₹${p.revenue.toFixed(0)})`).join(", ") || "none"}${r.comparison ? `, comparison: this month ₹${r.comparison.thisMonth?.toFixed(0)} vs last month ₹${r.comparison.lastMonth?.toFixed(0)} (${r.comparison.diffPct?.toFixed(1)}%)` : ""}`
    }
    if (a.action === "queryCustomers") {
      return `Step ${a.step} (customers): ${r.customers?.length || 0} found. ${r.customers?.map((c: any) => `${c.name}(₹${c.ltv?.toFixed(0)}, ${c.tier}, last ${c.lastPurchaseDate ? new Date(c.lastPurchaseDate).toLocaleDateString() : "never"})`).join("; ") || ""}`
    }
    if (a.action === "queryInventory") {
      return `Step ${a.step} (inventory): ${r.items?.length || 0} items. ${r.items?.map((i: any) => `${i.name} (stock ${i.stock}, reorder ${i.reorderLevel || 5})`).join("; ") || ""}`
    }
    if (a.action === "queryReports") {
      return `Step ${a.step} (report): revenue=₹${r.revenue?.toFixed(0)}, count=${r.salesCount}, topProducts=${r.topProducts?.length || 0}, topCustomers=${r.topCustomers?.length || 0}, lowStock=${r.lowStockItems?.length || 0}`
    }
    if (a.action === "tick_now") {
      return `Step ${a.step} (AI Employee ${r.roleId}): tick complete. actionsExecuted=${r.tickResult?.actionsExecuted}, proposalsCreated=${r.tickResult?.proposalsCreated}, errors=${r.tickResult?.errors?.length || 0}`
    }
    if (a.action === "draft_outreach") {
      return `Step ${a.step} (outreach): drafted ${r.drafts?.length || 0} messages. ${r.drafts?.map((d: any) => `To ${d.customerName} (${d.customerPhone}): "${d.draftMessage}"`).join("; ") || ""}`
    }
    // Generic
    return `Step ${a.step} (${a.system}.${a.action}): ${JSON.stringify(r).slice(0, 200)}`
  }).join("\n")

  const systemPrompt = `You are the AI Copilot for ${businessName}, an Indian ${businessType} business. The owner gave you a natural-language command + you executed it across the MindStack systems. Your job is to compose a friendly, concise response in the owner's voice that summarizes what you did + what the data shows.

# Owner's command
${command}

# Actions taken (each step's result)
${actionSummaries}

# Style
- Friendly, Indian-culturally appropriate (use Ji/Namaste naturally)
- Concise — 2-6 sentences max
- Use ₹ for rupees
- For data, present it as a readable summary, NOT raw JSON
- If something failed, apologize + suggest how to fix
- For outreach drafts, mention they're pending owner approval (the UI will show an Approve button)
- Don't use markdown formatting (the chat doesn't render it)

${ownerContext ? "# Owner directives + persona (MUST follow)\n" + ownerContext : ""}`

  try {
    const completion = await createChatWithRetry({
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: "Compose the response for the owner based on the actions taken above." },
      ],
      temperature: 0.5,
      max_tokens: 600,
      thinking: { type: "enabled" },  // Enable reasoning trace
    })
    const responseText = completion.choices?.[0]?.message?.content?.trim() || "Done! ✅"
    // Extract reasoning trace from the completion (if Z.AI exposes it)
    const reasoningTrace = completion.choices?.[0]?.message?.reasoning ||
                          completion.choices?.[0]?.message?.thinking_content ||
                          JSON.stringify({ systemPrompt_length: systemPrompt.length, actionCount: actionsTaken.length })
    return { responseText, reasoningTrace: typeof reasoningTrace === "string" ? reasoningTrace : JSON.stringify(reasoningTrace) }
  } catch (err: any) {
    console.error("[ai-agent] generateResponse LLM failed:", err?.message || err)
    // Fallback: simple text summary without LLM
    const fallback = actionsTaken.length === 0
      ? "I've processed your request."
      : `Done! ✅ I executed ${actionsTaken.length} step(s). The key result: ${summarizeFirstResult(actionsTaken[0])}`
    return { responseText: fallback, reasoningTrace: `LLM failed: ${err?.message || err}. Used fallback.` }
  }
}

function summarizeFirstResult(a: ActionTaken): string {
  if (a.result?.error) return `error — ${a.result.error}`
  if (a.action === "querySales") return `₹${a.result.totalRevenue?.toFixed(0) || 0} in sales (${a.result.count} invoices)`
  if (a.action === "queryCustomers") return `${a.result.customers?.length || 0} customers found`
  if (a.action === "queryInventory") return `${a.result.items?.length || 0} inventory items`
  return `${a.action} completed`
}

// ─── Follow-up Suggestions ──────────────────────────────────────────────────

async function getFollowUpSuggestions(tenantId: string, intent: string): Promise<string[]> {
  // Intent-specific follow-ups
  const byIntent: Record<string, string[]> = {
    sales_query: ["Top 3 customers", "Low stock items", "Compare this month vs last month"],
    customer_query: ["Send a win-back WhatsApp to top 3", "Create a Gold tier promo", "Today's sales"],
    inventory_query: ["Place a reorder for the top item", "Find substitute products", "Weekly report"],
    marketing_action: ["Create an ASSET promo too", "Schedule for tomorrow 10 AM", "Today's sales"],
    order_action: ["Send the PO to the supplier", "Create an invoice too", "Top 3 customers"],
    ticket_action: ["Find unassigned tickets", "Audit stale tickets", "Today's sales"],
    rule_action: ["Show all rules", "Activate the new rule", "Test it with a sample message"],
    ai_employee_action: ["Run another role", "What did R5 do today?", "View R7 daily briefing"],
    customer_outreach: ["Approve all drafts", "Edit the message to Anita", "Send to top 5 customers"],
    report_request: ["Send report to my email", "Schedule weekly auto-report", "Tax summary for last quarter"],
    directive_set: ["View all directives", "Add another directive", "Today's sales"],
    needs_more_info: ["Today's sales", "Top 3 customers", "Low stock items"],
  }
  return byIntent[intent] || ["Today's sales", "Top 3 customers", "Low stock items"]
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getTimeRangeBounds(timeRange: string): { from: Date; to: Date } {
  const now = new Date()
  const to = new Date(now)
  to.setHours(23, 59, 59, 999)
  const from = new Date(now)
  from.setHours(0, 0, 0, 0)

  switch (timeRange) {
    case "yesterday": {
      from.setDate(from.getDate() - 1)
      to.setDate(to.getDate() - 1)
      to.setHours(23, 59, 59, 999)
      return { from, to }
    }
    case "this_week": {
      const day = from.getDay() // 0 = Sunday
      from.setDate(from.getDate() - day) // start of week (Sunday)
      return { from, to }
    }
    case "last_week": {
      const day = from.getDay()
      from.setDate(from.getDate() - day - 7)
      to.setDate(to.getDate() - day - 1)
      return { from, to }
    }
    case "this_month": {
      from.setDate(1)
      return { from, to }
    }
    case "last_month": {
      from.setMonth(from.getMonth() - 1, 1)
      to.setMonth(to.getMonth(), 0) // last day of previous month
      to.setHours(23, 59, 59, 999)
      return { from, to }
    }
    case "today":
    default:
      return { from, to }
  }
}

function safeParse(s: string, fallback: any): any {
  try { return JSON.parse(s) } catch { return fallback }
}
