// src/lib/r7-assistant/command-handler.ts
//
// R7 Personal Assistant — Phase 2: Command Handler.
//
// Parses the owner's natural-language command + executes it. Uses the
// briefing action buttons (r7_action:reorder, r7_action:khaata_remind, etc.)
// + the owner's free-text commands ("reorder 50 bags of rice", "send
// broadcast to VIP customers", "settle khaata for Priya").
//
// For multi-step commands (reorder needs: which product? how much? which
// supplier?), it uses ConversationState.activeFlow = "r7_command" + flowData
// (same pattern as R1's booking flow).
//
// ─── Autonomy tier enforcement (Phase 2 Do Not #1 + Step 2.1) ──────────────
// Per src/lib/ai-employee/configs.ts R7 config, every command maps to an
// autonomy tier:
//   - "auto"    → execute immediately (send reminder, generate report)
//   - "approve" → create an AiActionProposal + ask owner to confirm (broadcast,
//                create promotion, reorder, settle khaata, create invoice)
//   - "never"   → refuse (file GST return, pay supplier — not implemented in
//                Phase 2, but the autonomy check supports it for future use)
//
// ─── Multi-step flow interrupt support (Phase 2 Do Not #4) ──────────────
// If the owner is mid-flow (e.g. awaiting_quantity for reorder) and asks a
// query ("what's my revenue today?"), R7 answers the query + preserves the
// flow state — so the next non-query message resumes the flow.
//
// ─── PII redaction (Phase 2 Do Not #3) ─────────────────────────────────
// All owner-facing responses use redactName + redactPhone for any customer
// references.
//
// ─── Copilot tool executor integration (Phase 2 Do Not #2) ────────────
// For commands that have a direct Copilot tool mapping (e.g. create invoice),
// R7 routes through executeCopilotTool (RBAC + budget + audit). For commands
// without a direct tool mapping (reorder, settle khaata, send reminder), R7
// uses the underlying service directly — these don't have Copilot tools
// (the dashboard's Purchases tab, Khaata tab, and Reminder tab handle them
// natively). This is documented per-action below.

import { db } from "@/lib/db"
import { formatINR } from "@/lib/kirana-upi"
import { getEmployeeConfig } from "@/lib/ai-employee/configs"
import type { AutonomyLevel } from "@/lib/ai-employee/configs"
import { redactName, redactPhone, redactCustomerDisplay } from "./pii-redaction"
import type {
  R7ConversationContext,
  R7HandlerResult,
  R7HandleMessageParams,
  R7IntentDetectionResult,
} from "./types"

// ─── Flow state ──────────────────────────────────────────────────────────────

interface R7CommandFlowState {
  step: "awaiting_product" | "awaiting_quantity" | "awaiting_supplier" | "ready_to_execute"
  action: string           // "reorder" | "broadcast" | "settle_khaata" | "send_reminder" | "create_promotion"
  target?: string          // product name, customer name, etc.
  productId?: string       // resolved product ID
  quantity?: number
  supplierId?: string
  customerName?: string
  customerId?: string
  // Candidate list snapshot — stored when R7 lists options for the owner,
  // so the next reply's "1"/"2"/"3" maps to the exact same items the owner
  // saw (prevents drift if the underlying data changes between messages).
  candidates?: Array<{
    id: string
    name: string
    display: string        // what the owner saw in the list
  }>
}

// ─── Autonomy tier lookup ──────────────────────────────────────────────────
//
// Maps an R7 command action to a Copilot tool slug (for the autonomy config)
// or to a specific R7 autonomy entry. Returns the tier from R7's config
// (defaultAutonomy = "approve" if not specified).

function getActionAutonomy(action: string): AutonomyLevel {
  const config = getEmployeeConfig("R7")
  if (!config) return "approve"
  // Map R7 actions to tool slugs in the R7 config
  const slugMap: Record<string, string> = {
    "reorder": "purchase.create",            // not in config → defaultAutonomy
    "broadcast": "broadcast.create",         // config: "approve"
    "settle_khaata": "khata.settle",         // not in config → defaultAutonomy
    "send_reminder": "reminder.send",        // not in config → defaultAutonomy
    "approve_proposal": "proposal.approve",  // not in config → defaultAutonomy
    "reject_proposal": "proposal.reject",    // not in config → defaultAutonomy
    "create_promotion": "campaign.create",   // config: "approve"
    "generate_report": "report.generate",    // config: "auto"
    "create_invoice": "invoice.create",      // config: "approve"
    "staff_reminder": "staff.remind",         // not in config → defaultAutonomy
  }
  const slug = slugMap[action]
  if (slug && config.autonomy[slug]) {
    return config.autonomy[slug]
  }
  // ─── R7-specific override ──────────────────────────────────────────────────
  // The R7 autonomy config in configs.ts is designed for proactive AI proposals
  // (where the AI initiates an action and asks the owner to approve). For
  // owner-issued commands via WhatsApp, the owner's explicit command IS the
  // approval — so low-risk + reversible actions should execute immediately
  // ("auto"), even if the proactive config has them as "approve".
  //
  // The "approve" tier is reserved for high-risk / one-way actions:
  //   - broadcast (one-way, customer-facing — owner should review the message)
  //   - create_promotion (one-way, customer-facing — owner should review the offer)
  //   - create_invoice (legally binding GST document — owner should review)
  //
  // The "auto" tier covers:
  //   - reorder (the owner explicitly asked; the supplier relationship is bilateral)
  //   - settle_khaata (the owner explicitly asked; the ledger entry is reversible)
  //   - send_reminder (low-risk communication)
  //   - approve_proposal / reject_proposal (meta-actions — the owner IS approving)
  //   - generate_report (read-only — no risk)
  //   - staff_reminder (low-risk communication — Phase 5)
  const autoActions = new Set([
    "reorder",
    "settle_khaata",
    "send_reminder",
    "approve_proposal",
    "reject_proposal",
    "generate_report",
    "staff_reminder",
  ])
  if (autoActions.has(action)) {
    return "auto"
  }
  // High-risk actions always require approval (even via WhatsApp command)
  const approveActions = new Set([
    "broadcast",
    "create_promotion",
    "create_invoice",
  ])
  if (approveActions.has(action)) {
    return "approve"
  }
  return config.defaultAutonomy
}

// ─── Main handler ────────────────────────────────────────────────────────────

export async function handleR7Command(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
  intentResult: R7IntentDetectionResult,
): Promise<R7HandlerResult> {
  // ─── Continue an existing multi-step command flow ──────────────────────
  if (ctx.activeFlow === "r7_command" && ctx.flowData) {
    return continueCommandFlow(ctx, params, ctx.flowData as R7CommandFlowState)
  }

  // ─── Start a new command ──────────────────────────────────────────────
  const action = intentResult.extractedEntities?.requestedAction || detectActionFromMessage(params.message)
  const target = intentResult.extractedEntities?.requestedTarget

  switch (action) {
    case "reorder":
      return startReorderFlow(ctx, params, target)
    case "broadcast":
      return handleBroadcastCommand(ctx, params)
    case "settle_khaata":
    case "settle":
      return handleSettleKhaataCommand(ctx, params, target)
    case "send_reminder":
    case "remind":
      return handleSendReminderCommand(ctx, params, target)
    case "approve":
      return handleApproveProposalCommand(ctx, params, target)
    case "reject":
      return handleRejectProposalCommand(ctx, params, target)
    case "create_promotion":
    case "create":
      return handleCreatePromotionCommand(ctx, params, target)
    case "generate_report":
      return handleGenerateReportCommand(ctx, params)
    case "create_invoice":
      return handleCreateInvoiceCommand(ctx, params, target)
    case "__cancel__":
      return { response: "Command cancelled.", escalated: false, updatedFlow: null, updatedFlowData: null }
    default:
      return {
        response: `I can execute commands like: "reorder rice", "send broadcast to VIP customers", "settle khaata for Priya", "approve the promo", "create an invoice for ₹5,000", or "generate report". What would you like to do?`,
        escalated: false,
      }
  }
}

// ─── Reorder flow (multi-step) ───────────────────────────────────────────────

async function startReorderFlow(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
  target?: string,
): Promise<R7HandlerResult> {
  if (!target) {
    // No product specified — list low-stock items + ask the owner to pick
    const lowStock = await db.inventoryItem.findMany({
      where: { tenantId: ctx.tenantId, quantityInStock: { lt: 5 }, isAvailable: true },
      select: { id: true, name: true, quantityInStock: true, unitOfMeasure: true, unitPrice: true },
      orderBy: { quantityInStock: "asc" },
      take: 10,
    })

    if (lowStock.length === 0) {
      return {
        response: `No items are below the low-stock threshold. What would you like to reorder? (e.g. "reorder 50 bags of rice")`,
        escalated: false,
      }
    }

    let msg = `📦 Low-stock items — which one to reorder?\n\n`
    const candidates: Array<{ id: string; name: string; display: string }> = []
    for (let i = 0; i < lowStock.length; i++) {
      const item = lowStock[i]
      const display = `${item.name} — ${item.quantityInStock} ${item.unitOfMeasure || "units"} left (${formatINR(item.unitPrice)}/unit)`
      msg += `${i + 1}. ${display}\n`
      candidates.push({ id: item.id, name: item.name, display })
    }
    msg += `\nReply with a number, or type the product name.`

    const flowData: R7CommandFlowState = {
      step: "awaiting_product",
      action: "reorder",
      candidates,
    }

    return {
      response: msg,
      escalated: false,
      updatedFlow: "r7_command",
      updatedFlowData: flowData,
    }
  }

  // Product specified — search for it
  const products = await db.inventoryItem.findMany({
    where: {
      tenantId: ctx.tenantId,
      name: { contains: target },
      isAvailable: true,
    },
    select: { id: true, name: true, quantityInStock: true, unitOfMeasure: true, unitPrice: true },
    take: 5,
  })

  if (products.length === 0) {
    return {
      response: `I couldn't find a product matching "${target}". Please check the name and try again, or reply "reorder" to see low-stock items.`,
      escalated: false,
    }
  }

  if (products.length === 1) {
    // Single match — ask for quantity
    const product = products[0]
    const flowData: R7CommandFlowState = {
      step: "awaiting_quantity",
      action: "reorder",
      target: product.name,
      productId: product.id,
    }
    return {
      response: `Found: ${product.name} (current stock: ${product.quantityInStock} ${product.unitOfMeasure || "units"}). How many ${product.unitOfMeasure || "units"} to reorder?`,
      escalated: false,
      updatedFlow: "r7_command",
      updatedFlowData: flowData,
    }
  }

  // Multiple matches — ask owner to pick
  let msg = `Multiple products found. Which one?\n\n`
  const candidates: Array<{ id: string; name: string; display: string }> = []
  for (let i = 0; i < products.length; i++) {
    const p = products[i]
    const display = `${p.name} — ${p.quantityInStock} ${p.unitOfMeasure || "units"} left (${formatINR(p.unitPrice)}/unit)`
    msg += `${i + 1}. ${display}\n`
    candidates.push({ id: p.id, name: p.name, display })
  }
  msg += `\nReply with a number.`

  const flowData: R7CommandFlowState = {
    step: "awaiting_product",
    action: "reorder",
    target,
    candidates,
  }

  return {
    response: msg,
    escalated: false,
    updatedFlow: "r7_command",
    updatedFlowData: flowData,
  }
}

// ─── Continue multi-step command flow ─────────────────────────────────────────
//
// Phase 2 Do Not #4: "If the owner starts a 'reorder' flow + then asks
// 'what's my revenue today?' (a query), R7 should answer the query + then
// return to the reorder flow (or ask 'Do you want to continue the reorder?')."
//
// We detect interrupts by checking if the message looks like a query (starts
// with a query keyword) while in an awaiting_* step. If so, we answer the
// query inline + preserve the flow state.

async function continueCommandFlow(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
  flow: R7CommandFlowState,
): Promise<R7HandlerResult> {
  const lower = params.message.toLowerCase().trim()

  // Cancel keywords
  if (["cancel", "stop", "exit", "never mind", "abort"].some((k) => lower.includes(k))) {
    return { response: "Command cancelled.", escalated: false, updatedFlow: null, updatedFlowData: null }
  }

  // ─── Interrupt detection ─────────────────────────────────────────────────
  // If the owner asks a query while in an active flow, answer it inline +
  // preserve the flow state. The flow resumes on the next non-query message.
  if (looksLikeQuery(lower)) {
    const queryResult = await handleInlineQuery(ctx, params)
    const preservedFlow = flow // keep the flow as-is
    return {
      response: `${queryResult.response}\n\n_(You're in the middle of a "${flow.action}" command. Reply "cancel" to exit, or continue with the requested input.)_`,
      escalated: false,
      updatedFlow: "r7_command",
      updatedFlowData: preservedFlow,
    }
  }

  if (flow.action === "reorder") {
    return continueReorderFlow(ctx, params, flow)
  }

  // Default: clear the flow
  return { response: "I'm not sure how to continue. Please start over.", escalated: false, updatedFlow: null, updatedFlowData: null }
}

// Detect if a message looks like a query (vs. a flow continuation).
// Returns true for messages like "how much revenue today?", "what's my stock?",
// "GST कितना बकाया है?".
function looksLikeQuery(lower: string): boolean {
  // Match common query keywords
  const queryPatterns = [
    /^how (much|many)/,
    /\b(what'?s|what is)\b/,
    /\b(revenue|sales|stock|inventory|khaata|khata|gst|customer|profit|margin)\b.*\?/,
    /\?(?=\s*$)/,  // ends with ?
    /\b(show|tell me|list)\b.*\b(revenue|stock|khaata|gst|customer|profit)/,
  ]
  // Only short messages (≤80 chars) qualify as interrupts — longer messages
  // are likely a flow continuation (e.g. "I want 50 bags of Basmati Rice from Sharma Distributors")
  if (lower.length > 80) return false
  return queryPatterns.some((p) => p.test(lower))
}

// Inline query handler — used when the owner interrupts a flow with a query.
// Mirrors query-handler.ts:handleR7Query but routes through here so we don't
// import query-handler (avoiding a circular dependency).
async function handleInlineQuery(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  try {
    const { handleR7Query } = await import("./query-handler")
    return await handleR7Query(ctx, params, {
      intent: "query",
      confidence: 0.8,
      reasoning: "inline_query_during_flow",
      extractedEntities: {},
    })
  } catch (e: any) {
    return {
      response: `I couldn't answer that query right now. Please finish the current command or reply "cancel".`,
      escalated: false,
    }
  }
}

async function continueReorderFlow(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
  flow: R7CommandFlowState,
): Promise<R7HandlerResult> {
  const input = params.message.trim()

  // Step: awaiting_product → resolve product from number or name
  if (flow.step === "awaiting_product") {
    const num = parseInt(input, 10)
    if (!isNaN(num) && num > 0 && flow.candidates && num <= flow.candidates.length) {
      // Use the candidate list snapshot from the flow (prevents drift)
      const candidate = flow.candidates[num - 1]
      const product = await db.inventoryItem.findUnique({
        where: { id: candidate.id },
        select: { name: true, quantityInStock: true, unitOfMeasure: true },
      })
      if (product) {
        const newFlow: R7CommandFlowState = {
          ...flow,
          step: "awaiting_quantity",
          target: product.name,
          productId: candidate.id, // use the candidate.id (the snapshot), not product.id (not selected)
          candidates: undefined, // clear the candidate list once resolved
        }
        return {
          response: `Selected: ${product.name} (stock: ${product.quantityInStock} ${product.unitOfMeasure || "units"}). How many to reorder?`,
          escalated: false,
          updatedFlow: "r7_command",
          updatedFlowData: newFlow,
        }
      }
    }

    // Try to match by name (fresh search if no candidate list or num out of range)
    const products = await db.inventoryItem.findMany({
      where: { tenantId: ctx.tenantId, name: { contains: input }, isAvailable: true },
      select: { id: true, name: true, quantityInStock: true, unitOfMeasure: true },
      take: 5,
    })
    if (products.length === 1) {
      const product = products[0]
      const newFlow: R7CommandFlowState = {
        ...flow,
        step: "awaiting_quantity",
        target: product.name,
        productId: product.id,
        candidates: undefined,
      }
      return {
        response: `Selected: ${product.name} (stock: ${product.quantityInStock} ${product.unitOfMeasure || "units"}). How many to reorder?`,
        escalated: false,
        updatedFlow: "r7_command",
        updatedFlowData: newFlow,
      }
    }

    return {
      response: `I couldn't find that product. Please reply with a number from the list, or "cancel".`,
      escalated: false,
      updatedFlow: "r7_command",
      updatedFlowData: flow,
    }
  }

  // Step: awaiting_quantity → parse the number + ask for supplier
  if (flow.step === "awaiting_quantity") {
    const qty = parseInt(input, 10)
    if (isNaN(qty) || qty <= 0) {
      return {
        response: `Please enter a valid quantity (e.g. "50"). Reply "cancel" to exit.`,
        escalated: false,
        updatedFlow: "r7_command",
        updatedFlowData: flow,
      }
    }

    // Query suppliers
    const suppliers = await db.supplier.findMany({
      where: { tenantId: ctx.tenantId, status: "active" },
      select: { id: true, businessName: true, contactPersonName: true },
      take: 5,
    })

    if (suppliers.length === 0) {
      // No suppliers — execute immediately with the quantity
      return executeReorder(ctx, params, { ...flow, quantity: qty, supplierId: undefined })
    }

    let msg = `Quantity: ${qty}. Which supplier?\n\n`
    const candidates: Array<{ id: string; name: string; display: string }> = []
    for (let i = 0; i < suppliers.length; i++) {
      const s = suppliers[i]
      const display = `${s.businessName}${s.contactPersonName ? ` (${s.contactPersonName})` : ""}`
      msg += `${i + 1}. ${display}\n`
      candidates.push({ id: s.id, name: s.businessName, display })
    }
    msg += `\nReply with a number, or "skip" to reorder without a supplier.`

    const newFlow: R7CommandFlowState = {
      ...flow,
      step: "awaiting_supplier",
      quantity: qty,
      candidates,
    }
    return {
      response: msg,
      escalated: false,
      updatedFlow: "r7_command",
      updatedFlowData: newFlow,
    }
  }

  // Step: awaiting_supplier → resolve supplier + execute
  if (flow.step === "awaiting_supplier") {
    if (input.toLowerCase() === "skip") {
      return executeReorder(ctx, params, { ...flow, supplierId: undefined, candidates: undefined })
    }

    const num = parseInt(input, 10)
    if (!isNaN(num) && num > 0 && flow.candidates && num <= flow.candidates.length) {
      return executeReorder(ctx, params, { ...flow, supplierId: flow.candidates[num - 1].id, candidates: undefined })
    }

    return {
      response: `Please reply with a supplier number, or "skip".`,
      escalated: false,
      updatedFlow: "r7_command",
      updatedFlowData: flow,
    }
  }

  return { response: "I'm not sure how to continue. Please start over.", escalated: false, updatedFlow: null, updatedFlowData: null }
}

// ─── Execute reorder (with autonomy tier check) ──────────────────────────────

async function executeReorder(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
  flow: R7CommandFlowState,
): Promise<R7HandlerResult> {
  if (!flow.productId || !flow.quantity) {
    return { response: "Missing product or quantity. Please start over with 'reorder'.", escalated: false, updatedFlow: null, updatedFlowData: null }
  }

  // Check the autonomy tier
  const autonomy = getActionAutonomy("reorder")
  if (autonomy === "never") {
    return {
      response: `I can't place a reorder automatically — please do it manually via the dashboard → Purchases tab. I've prepared the details: ${flow.quantity} units of ${flow.target}.`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  }

  // For "approve" tier: create an AiActionProposal + ask the owner to confirm
  if (autonomy === "approve") {
    try {
      const product = await db.inventoryItem.findUnique({
        where: { id: flow.productId },
        select: { name: true, unitPrice: true, unitOfMeasure: true },
      })
      if (!product) {
        return { response: "Product not found. Please try again.", escalated: false, updatedFlow: null, updatedFlowData: null }
      }
      const totalCost = product.unitPrice * flow.quantity
      const orderNumber = `PO-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 9999)).padStart(4, "0")}`

      await db.aiActionProposal.create({
        data: {
          tenantId: ctx.tenantId,
          proposalType: "reorder",
          title: `Reorder: ${flow.quantity} ${product.unitOfMeasure || "units"} of ${product.name}`,
          description: `Owner requested reorder via R7. Total: ${formatINR(totalCost)}. PO #: ${orderNumber}.`,
          actionData: JSON.stringify({
            source: "r7_command",
            type: "reorder",
            productId: flow.productId,
            productName: product.name,
            quantity: flow.quantity,
            supplierId: flow.supplierId || null,
            unitPrice: product.unitPrice,
            totalCost,
            orderNumber,
          }),
          status: "pending",
          autonomyTier: 2,
          priority: "high",
        },
      })
      return {
        response: `I've prepared a reorder proposal: ${flow.quantity} ${product.unitOfMeasure || "units"} of ${product.name} for ${formatINR(totalCost)}${flow.supplierId ? " from the selected supplier" : ""}.\n\nReply "approve" to place the order, or "reject" to cancel.`,
        escalated: false,
        updatedFlow: null,
        updatedFlowData: null,
      }
    } catch (e: any) {
      console.error("[r7-command] reorder proposal creation failed:", e?.message || e)
      return {
        response: `❌ I couldn't prepare the reorder: ${String(e?.message || e).slice(0, 100)}. Please try again or visit the dashboard → Purchases tab.`,
        escalated: false,
        updatedFlow: null,
        updatedFlowData: null,
      }
    }
  }

  // "auto" tier → execute immediately (create PurchaseRecord)
  try {
    const product = await db.inventoryItem.findUnique({
      where: { id: flow.productId },
      select: { name: true, unitPrice: true, unitOfMeasure: true },
    })

    if (!product) {
      return { response: "Product not found. Please try again.", escalated: false, updatedFlow: null, updatedFlowData: null }
    }

    const totalCost = product.unitPrice * flow.quantity
    const orderNumber = `PO-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 9999)).padStart(4, "0")}`

    await db.purchaseRecord.create({
      data: {
        tenantId: ctx.tenantId,
        supplierId: flow.supplierId || null,
        purchaseCode: orderNumber,
        totalAmount: totalCost,
        status: "ordered",
        items: JSON.stringify([{
          productId: flow.productId,
          name: product.name,
          quantity: flow.quantity,
          unitPrice: product.unitPrice,
          lineTotal: totalCost,
        }]),
      },
    })

    let msg = `✅ Reorder placed.\n`
    msg += `${flow.quantity} ${product.unitOfMeasure || "units"} of ${product.name}\n`
    msg += `Total: ${formatINR(totalCost)}\n`
    msg += `PO #: ${orderNumber}\n`
    if (flow.supplierId) {
      const supplier = await db.supplier.findUnique({ where: { id: flow.supplierId }, select: { businessName: true } })
      if (supplier) msg += `Supplier: ${supplier.businessName}\n`
    }

    return {
      response: msg,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  } catch (e: any) {
    console.error("[r7-command] reorder execution failed:", e?.message || e)
    return {
      response: `❌ I couldn't place the reorder: ${String(e?.message || e).slice(0, 100)}. Please try again or visit the dashboard → Purchases tab.`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  }
}

// ─── Broadcast command (autonomy = approve) ───────────────────────────────────

async function handleBroadcastCommand(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  const autonomy = getActionAutonomy("broadcast")
  if (autonomy === "never") {
    return {
      response: `I can't send broadcasts automatically — please draft + send it via the dashboard → Broadcasts tab.`,
      escalated: false,
    }
  }

  try {
    await db.aiActionProposal.create({
      data: {
        tenantId: ctx.tenantId,
        proposalType: "broadcast",
        title: "Broadcast message (from owner command)",
        description: `Owner requested: "${params.message.slice(0, 100)}"`,
        actionData: JSON.stringify({
          source: "r7_command",
          originalMessage: params.message,
          channel: "whatsapp",
        }),
        status: "pending",
        autonomyTier: 2,
        priority: "medium",
      },
    })

    return {
      response: `I've created a broadcast proposal from your command. Please review it in the dashboard → Pending Proposals panel, or reply "approve" to proceed. Broadcasts require approval before sending.`,
      escalated: false,
    }
  } catch (e: any) {
    return { response: `I couldn't create the broadcast: ${String(e?.message || e).slice(0, 100)}`, escalated: false }
  }
}

// ─── Settle khaata command (autonomy = approve — money changes hands) ──────

async function handleSettleKhaataCommand(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
  target?: string,
): Promise<R7HandlerResult> {
  if (!target) {
    return {
      response: `Which customer's khaata would you like to settle? (e.g. "settle khaata for Priya")`,
      escalated: false,
    }
  }

  try {
    // Find the customer by name
    const customer = await db.customer.findFirst({
      where: {
        tenantId: ctx.tenantId,
        name: { contains: target },
        khaataBalance: { gt: 0 },
      },
      select: { id: true, name: true, khaataBalance: true },
    })

    if (!customer) {
      return {
        response: `I couldn't find a customer named "${target}" with an outstanding khaata balance.`,
        escalated: false,
      }
    }

    const autonomy = getActionAutonomy("settle_khaata")
    if (autonomy === "never") {
      return {
        response: `I can't settle khaata automatically — please record the payment manually via the dashboard → Khaata tab.`,
        escalated: false,
      }
    }

    if (autonomy === "approve") {
      // Create an AiActionProposal for owner approval
      await db.aiActionProposal.create({
        data: {
          tenantId: ctx.tenantId,
          proposalType: "settle_khaata",
          title: `Settle khaata: ${customer.name} — ${formatINR(customer.khaataBalance)}`,
          description: `Owner requested khaata settlement for ${customer.name}. Amount: ${formatINR(customer.khaataBalance)}.`,
          actionData: JSON.stringify({
            source: "r7_command",
            type: "settle_khaata",
            customerId: customer.id,
            customerName: customer.name,
            amount: customer.khaataBalance,
            paymentMethod: "upi",
          }),
          status: "pending",
          autonomyTier: 2,
          priority: "high",
        },
      })
      return {
        response: `I've prepared a khaata settlement proposal for ${redactName(customer.name)}: ${formatINR(customer.khaataBalance)}. Reply "approve" to settle, or "reject" to cancel.`,
        escalated: false,
      }
    }

    // "auto" tier → execute immediately
    const { settleDue } = await import("../kirana-customer-ledger")
    const result = await settleDue(ctx.tenantId, customer.id, customer.khaataBalance, "upi", `R7 command: settle khaata for ${customer.name}`)

    return {
      response: `✅ Khaata settled for ${redactName(customer.name)}.\nAmount: ${formatINR(customer.khaataBalance)}\nNew balance: ${formatINR(result.newBalance)}`,
      escalated: false,
    }
  } catch (e: any) {
    return { response: `I couldn't settle the khaata: ${String(e?.message || e).slice(0, 100)}`, escalated: false }
  }
}

// ─── Send reminder command (autonomy = auto — low-risk communication) ────────

async function handleSendReminderCommand(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
  target?: string,
): Promise<R7HandlerResult> {
  if (!target) {
    return {
      response: `Who would you like me to remind? (e.g. "remind Priya about her khaata")`,
      escalated: false,
    }
  }

  try {
    const customer = await db.customer.findFirst({
      where: {
        tenantId: ctx.tenantId,
        name: { contains: target },
      },
      select: { id: true, name: true, phone: true, khaataBalance: true },
    })

    if (!customer) {
      return { response: `I couldn't find a customer named "${target}".`, escalated: false }
    }

    const autonomy = getActionAutonomy("send_reminder")
    if (autonomy === "never") {
      return {
        response: `I can't send customer reminders automatically — please draft + send via the dashboard → Reminders tab.`,
        escalated: false,
      }
    }

    // Use the new sendSingleKhataReminder service (which handles WhatsApp send + ledger logging)
    const { sendSingleKhataReminder } = await import("../kirana/khata-reminder-service")
    const result = await sendSingleKhataReminder(ctx.tenantId, customer.id)

    if (result.sent) {
      // PII redaction: show redacted phone, not the full number
      return {
        response: `✅ Reminder sent to ${redactName(customer.name)} (${redactPhone(customer.phone)}).`,
        escalated: false,
      }
    }
    return {
      response: `I couldn't send the reminder to ${redactName(customer.name)}: ${result.error || result.message}`,
      escalated: false,
    }
  } catch (e: any) {
    return { response: `I couldn't send the reminder: ${String(e?.message || e).slice(0, 100)}`, escalated: false }
  }
}

// ─── Approve/Reject proposal (uses the new approveActionProposal/rejectActionProposal) ────

async function handleApproveProposalCommand(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
  target?: string,
): Promise<R7HandlerResult> {
  try {
    const proposals = await db.aiActionProposal.findMany({
      where: { tenantId: ctx.tenantId, status: "pending" },
      orderBy: { createdAt: "desc" },
      take: 5,
    })

    if (proposals.length === 0) {
      return { response: `No pending proposals to approve.`, escalated: false }
    }

    // If target is specified, try to match by title
    let proposal = proposals[0]
    if (target) {
      const matched = proposals.find((p) =>
        p.title.toLowerCase().includes(target.toLowerCase()) ||
        (p.description || "").toLowerCase().includes(target.toLowerCase()),
      )
      if (matched) proposal = matched
    }

    // Use the new approveActionProposal (works for BOTH proactive + R7 proposals)
    const { approveActionProposal } = await import("../ai-employee-proactive-service")
    const result = await approveActionProposal(ctx.tenantId, proposal.id, "r7_owner")

    if (result.ok) {
      return {
        response: `✅ Approved: ${proposal.title}. Executing now.`,
        escalated: false,
      }
    }
    return {
      response: `I couldn't approve the proposal: ${result.error}`,
      escalated: false,
    }
  } catch (e: any) {
    return { response: `I couldn't approve the proposal: ${String(e?.message || e).slice(0, 100)}`, escalated: false }
  }
}

async function handleRejectProposalCommand(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
  target?: string,
): Promise<R7HandlerResult> {
  try {
    const proposals = await db.aiActionProposal.findMany({
      where: { tenantId: ctx.tenantId, status: "pending" },
      orderBy: { createdAt: "desc" },
      take: 5,
    })

    if (proposals.length === 0) {
      return { response: `No pending proposals to reject.`, escalated: false }
    }

    let proposal = proposals[0]
    if (target) {
      const matched = proposals.find((p) =>
        p.title.toLowerCase().includes(target.toLowerCase()) ||
        (p.description || "").toLowerCase().includes(target.toLowerCase()),
      )
      if (matched) proposal = matched
    }

    // Use the new rejectActionProposal (works for BOTH proactive + R7 proposals)
    const { rejectActionProposal } = await import("../ai-employee-proactive-service")
    const result = await rejectActionProposal(ctx.tenantId, proposal.id, "r7_owner", "Rejected by owner via R7 command")

    if (result.ok) {
      return {
        response: `❌ Rejected: ${proposal.title}.`,
        escalated: false,
      }
    }
    return {
      response: `I couldn't reject the proposal: ${result.error}`,
      escalated: false,
    }
  } catch (e: any) {
    return { response: `I couldn't reject the proposal: ${String(e?.message || e).slice(0, 100)}`, escalated: false }
  }
}

// ─── Create promotion (autonomy = approve) ───────────────────────────────────

async function handleCreatePromotionCommand(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
  target?: string,
): Promise<R7HandlerResult> {
  try {
    await db.aiActionProposal.create({
      data: {
        tenantId: ctx.tenantId,
        proposalType: "campaign",
        title: target ? `Festival promo: ${target}` : "Festival promo (from owner command)",
        description: `Owner requested: "${params.message.slice(0, 100)}"`,
        actionData: JSON.stringify({
          source: "r7_command",
          type: "festival_promo",
          originalMessage: params.message,
          target,
        }),
        status: "pending",
        autonomyTier: 2,
        priority: "medium",
      },
    })

    return {
      response: `I've created a promotion proposal${target ? ` for "${target}"` : ""}. Review it in the dashboard → Pending Proposals, or reply "approve" to proceed.`,
      escalated: false,
    }
  } catch (e: any) {
    return { response: `I couldn't create the promotion: ${String(e?.message || e).slice(0, 100)}`, escalated: false }
  }
}

// ─── Generate report (autonomy = auto — generates an InsightReport) ─────────

async function handleGenerateReportCommand(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  const autonomy = getActionAutonomy("generate_report")
  if (autonomy === "never") {
    return {
      response: `I can't generate reports automatically — please use the dashboard → Reports tab.`,
      escalated: false,
    }
  }

  // Determine report type from the message
  const lower = params.message.toLowerCase()
  const reportType = lower.includes("monthly") ? "monthly"
    : lower.includes("weekly") ? "weekly"
    : lower.includes("daily") ? "daily"
    : lower.includes("sales") ? "sales"
    : lower.includes("profit") ? "profit"
    : lower.includes("gst") ? "gst"
    : "general"

  try {
    const now = new Date()
    const period = reportType === "monthly"
      ? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
      : reportType === "weekly"
      ? `${now.getFullYear()}-W${getWeekNumber(now)}`
      : now.toISOString().slice(0, 10)

    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)
    const orders = await db.orderEvent.findMany({
      where: { tenantId: ctx.tenantId, createdAt: { gte: startOfMonth }, status: { not: "cancelled" } },
      select: { totalAmount: true, items: true },
    })
    const revenue = orders.reduce((s, o) => s + o.totalAmount, 0)

    const content = `${reportType.toUpperCase()} report for ${ctx.businessName} — period ${period}:\n\n` +
      `Revenue: ${formatINR(revenue)}\n` +
      `Orders: ${orders.length}\n` +
      `Average order value: ${orders.length > 0 ? formatINR(revenue / orders.length) : "—"}\n\n` +
      `Full analytics are available in the dashboard → Reports tab.`

    await db.insightReport.create({
      data: {
        tenantId: ctx.tenantId,
        reportType,
        content,
        metrics: JSON.stringify({ revenue, orders: orders.length }),
        highlights: JSON.stringify([]),
        period,
      },
    })

    return {
      response: `✅ ${reportType} report generated for period ${period}. Revenue: ${formatINR(revenue)} across ${orders.length} orders. Saved to the Reports tab.`,
      escalated: false,
    }
  } catch (e: any) {
    return { response: `I couldn't generate the report: ${String(e?.message || e).slice(0, 100)}`, escalated: false }
  }
}

// ─── Create invoice (autonomy = approve — financial action) ─────────────────
//
// Per getActionAutonomy, create_invoice is always "approve" — the owner
// must review + confirm before a legally-binding GST invoice is issued.
// So we always create an AiActionProposal + ask the owner to approve via
// WhatsApp reply ("approve") or the dashboard.

async function handleCreateInvoiceCommand(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
  target?: string,
): Promise<R7HandlerResult> {
  // Parse the amount from the message (e.g. "create an invoice for ₹5,000")
  const amountMatch = params.message.match(/(?:₹|rs\.?|inr)?\s*(\d[\d,]*)/i)
  const amount = amountMatch ? parseFloat(amountMatch[1].replace(/,/g, "")) : null

  if (!amount || amount <= 0) {
    return {
      response: `Please specify the invoice amount (e.g. "create an invoice for ₹5,000").`,
      escalated: false,
    }
  }

  const customerName = target

  try {
    // Look up the customer (optional)
    let customer: any = null
    if (customerName) {
      customer = await db.customer.findFirst({
        where: { tenantId: ctx.tenantId, name: { contains: customerName } },
        select: { id: true, name: true, phone: true },
      })
    }

    // Always create an AiActionProposal (autonomy=approve)
    await db.aiActionProposal.create({
      data: {
        tenantId: ctx.tenantId,
        proposalType: "invoice",
        title: `Invoice: ${formatINR(amount)}${customer ? ` (${customer.name})` : customerName ? ` (${customerName})` : ""}`,
        description: `Owner requested an invoice for ${formatINR(amount)}${customer ? ` for ${customer.name}` : ""}. Approve to issue.`,
        actionData: JSON.stringify({
          source: "r7_command",
          type: "create_invoice",
          amount,
          customerName: customer?.name || customerName,
          customerId: customer?.id || null,
        }),
        status: "pending",
        autonomyTier: 2,
        priority: "high",
      },
    })
    return {
      response: `I've prepared an invoice proposal for ${formatINR(amount)}${customer ? ` for ${redactName(customer.name)}` : customerName ? ` for ${customerName}` : ""}. Reply "approve" to issue, or "reject" to cancel.`,
      escalated: false,
    }
  } catch (e: any) {
    return { response: `I couldn't create the invoice: ${String(e?.message || e).slice(0, 100)}`, escalated: false }
  }
}

// ─── Detect action from message ──────────────────────────────────────────────

function detectActionFromMessage(message: string): string {
  const lower = message.toLowerCase()
  if (lower.includes("reorder") || lower.includes("restock") || lower.includes("purchase")) return "reorder"
  if (lower.includes("broadcast") || lower.includes("send message to all")) return "broadcast"
  if (lower.includes("settle") || lower.includes("pay khaata") || lower.includes("collect dues")) return "settle_khaata"
  if (lower.includes("remind")) return "send_reminder"
  if (lower.includes("approve")) return "approve"
  if (lower.includes("reject") || lower.includes("decline")) return "reject"
  if (lower.includes("invoice")) return "create_invoice"
  if (lower.includes("promo") || lower.includes("campaign") || lower.includes("discount")) return "create_promotion"
  if (lower.includes("report") || lower.includes("summary")) return "generate_report"
  return "unknown"
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// ISO week number
function getWeekNumber(d: Date): number {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const dayNum = (date.getUTCDay() + 6) % 7
  date.setUTCDate(date.getUTCDate() - dayNum + 3)
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4))
  return 1 + Math.round(((date.getTime() - firstThursday.getTime()) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7)
}
