// src/lib/r7-assistant/insight-handler.ts
//
// R7 Personal Assistant — Phase 2: Insight Handler.
//
// Runs analytics queries + formats the answer as a rich WhatsApp message.
// Different from the query handler (which answers factual questions like
// "how much revenue?") — the insight handler answers analytical questions
// like "who are my top customers?" or "what's selling well?".
//
// ─── Per-vertical dispatch (Phase 2 Step 3.2) ──────────────────────────────
// Expiring items query dispatches to MedDrug for medical_store vertical
// (which uses MedDrug.expiryDate, not InventoryItem.expiryDate).
//
// ─── PII redaction (Phase 2 Do Not #3) ─────────────────────────────────────
// All owner-facing responses use `redactName` for customer names — the
// owner sees "Priya S." not the full name + no phone numbers.
//
// ─── Khaata aging ────────────────────────────────────────────────────────
// Uses the new src/lib/kirana/khata-analytics-service.ts:getKhataAging
// (created in this Phase 2 deep validation) — falls back to a manual
// computation if the service isn't available (defensive).

import { db } from "@/lib/db"
import { formatINR } from "@/lib/kirana-upi"
import { redactName } from "./pii-redaction"
import type {
  R7ConversationContext,
  R7HandlerResult,
  R7HandleMessageParams,
  R7IntentDetectionResult,
} from "./types"

// ─── Main handler ────────────────────────────────────────────────────────────

export async function handleR7Insight(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
  intentResult: R7IntentDetectionResult,
): Promise<R7HandlerResult> {
  const message = params.message.toLowerCase()

  if (message.includes("top customer") || message.includes("best customer") || message.includes("vip customer")) {
    return handleTopCustomers(ctx)
  }

  if (message.includes("selling well") || message.includes("best selling") || message.includes("top product") || message.includes("popular")) {
    return handleTopProducts(ctx)
  }

  if (message.includes("expir") || message.includes("expire")) {
    return handleExpiringItems(ctx)
  }

  if (message.includes("profit") || message.includes("margin")) {
    return handleProfitMargin(ctx)
  }

  if (message.includes("hasn't visited") || message.includes("not visited") || message.includes("churn") || message.includes("inactive")) {
    return handleChurnRisk(ctx)
  }

  if (message.includes("khaata aging") || message.includes("aging")) {
    return handleKhaataAging(ctx)
  }

  if (message.includes("cash flow") || message.includes("cashflow")) {
    return handleCashFlow(ctx)
  }

  // Default: LLM-based insight
  return handleUnstructuredInsight(ctx, params)
}

// ─── Top customers ───────────────────────────────────────────────────────────

async function handleTopCustomers(ctx: R7ConversationContext): Promise<R7HandlerResult> {
  try {
    const businessType = ctx.businessType
    let customers: Array<{ name: string | null; phone: string | null; lifetimeValue: number; totalOrders: number }> = []

    if (businessType === "salon") {
      const salonCustomers = await (db as any).salonCustomer?.findMany({
        where: { tenantId: ctx.tenantId, lifetimeValue: { gt: 0 } },
        select: { name: true, phone: true, lifetimeValue: true, totalVisits: true },
        orderBy: { lifetimeValue: "desc" },
        take: 10,
      }).catch(() => []) ?? []
      customers = (salonCustomers as any[]).map((c) => ({
        name: c.name,
        phone: c.phone,
        lifetimeValue: c.lifetimeValue || 0,
        totalOrders: c.totalVisits || 0,
      }))
    } else if (businessType === "coaching") {
      // Coaching: aggregate fees per student
      const students = await (db as any).coachingStudent?.findMany({
        where: { tenantId: ctx.tenantId },
        select: { id: true, name: true, phone: true },
        take: 100,
      }).catch(() => []) ?? []
      // Compute lifetime value from CoachingFeeRecord
      const studentIds = (students as any[]).map((s) => s.id)
      const fees = await (db as any).coachingFeeRecord?.findMany({
        where: { tenantId: ctx.tenantId, studentId: { in: studentIds }, status: "paid" },
        select: { studentId: true, amount: true },
      }).catch(() => []) ?? []
      const ltvMap = new Map<string, number>()
      for (const f of (fees as any[])) {
        ltvMap.set(f.studentId, (ltvMap.get(f.studentId) || 0) + (f.amount || 0))
      }
      customers = (students as any[])
        .map((s) => ({ name: s.name, phone: s.phone, lifetimeValue: ltvMap.get(s.id) || 0, totalOrders: 0 }))
        .filter((c) => c.lifetimeValue > 0)
        .sort((a, b) => b.lifetimeValue - a.lifetimeValue)
        .slice(0, 10)
    } else {
      // Retail / kirana / restaurant / msme / other: Customer
      customers = await db.customer.findMany({
        where: { tenantId: ctx.tenantId, lifetimeValue: { gt: 0 } },
        select: { name: true, phone: true, lifetimeValue: true, totalOrders: true },
        orderBy: { lifetimeValue: "desc" },
        take: 10,
      })
    }

    if (customers.length === 0) {
      return { response: `No customers with purchase history yet. Once you have sales, I can identify your top customers.`, escalated: false }
    }

    let msg = `🏆 Top 10 Customers:\n\n`
    for (let i = 0; i < customers.length; i++) {
      const c = customers[i]
      const displayName = redactName(c.name)
      msg += `${i + 1}. ${displayName} — ${formatINR(c.lifetimeValue)} (${c.totalOrders} orders)\n`
    }

    return { response: msg, escalated: false }
  } catch (e: any) {
    return { response: `I couldn't fetch the top customers: ${String(e?.message || e).slice(0, 100)}`, escalated: false }
  }
}

// ─── Top products ──────────────────────────────────────────────────────────────

async function handleTopProducts(ctx: R7ConversationContext): Promise<R7HandlerResult> {
  try {
    const businessType = ctx.businessType
    let topProducts: Array<{ name: string; qty: number; revenue: number }> = []

    if (businessType === "restaurant") {
      // Restaurant: aggregate RestOrder.items JSON
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
      const restOrders = await (db as any).restOrder?.findMany({
        where: { tenantId: ctx.tenantId, createdAt: { gte: thirtyDaysAgo } },
        select: { items: true, totalAmount: true },
        take: 200,
      }).catch(() => []) ?? []
      const productMap = new Map<string, { qty: number; revenue: number }>()
      for (const o of (restOrders as any[])) {
        try {
          const items = JSON.parse(o.items || "[]")
          for (const item of items) {
            const name = item.name || "Unknown"
            const qty = item.quantity || 1
            const lineTotal = (item.unitPrice || 0) * qty
            const existing = productMap.get(name) || { qty: 0, revenue: 0 }
            existing.qty += qty
            existing.revenue += lineTotal
            productMap.set(name, existing)
          }
        } catch {}
      }
      topProducts = Array.from(productMap.entries())
        .map(([name, data]) => ({ name, qty: data.qty, revenue: data.revenue }))
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 10)
    } else if (businessType === "salon") {
      // Salon: aggregate SalonInvoice.itemsJson
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
      const salonInvoices = await (db as any).salonInvoice?.findMany({
        where: { tenantId: ctx.tenantId, invoiceDate: { gte: thirtyDaysAgo } },
        select: { itemsJson: true, grandTotal: true },
        take: 200,
      }).catch(() => []) ?? []
      const productMap = new Map<string, { qty: number; revenue: number }>()
      for (const inv of (salonInvoices as any[])) {
        try {
          const items = JSON.parse(inv.itemsJson || "[]")
          for (const item of items) {
            const name = item.name || "Unknown"
            const qty = item.qty || 1
            const lineTotal = item.amount || 0
            const existing = productMap.get(name) || { qty: 0, revenue: 0 }
            existing.qty += qty
            existing.revenue += lineTotal
            productMap.set(name, existing)
          }
        } catch {}
      }
      topProducts = Array.from(productMap.entries())
        .map(([name, data]) => ({ name, qty: data.qty, revenue: data.revenue }))
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 10)
    } else {
      // Retail / kirana / other: OrderEvent.items JSON
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
      const orders = await db.orderEvent.findMany({
        where: { tenantId: ctx.tenantId, createdAt: { gte: thirtyDaysAgo }, status: { not: "cancelled" } },
        select: { items: true, totalAmount: true },
        take: 100,
      })

      const productMap = new Map<string, { qty: number; revenue: number }>()
      for (const o of orders) {
        try {
          const items = JSON.parse(o.items || "[]")
          for (const item of items) {
            const name = item.name || item.productName || "Unknown"
            const qty = item.quantity || 1
            const lineTotal = item.lineTotal || item.total || 0
            const existing = productMap.get(name) || { qty: 0, revenue: 0 }
            existing.qty += qty
            existing.revenue += lineTotal
            productMap.set(name, existing)
          }
        } catch {}
      }

      topProducts = Array.from(productMap.entries())
        .map(([name, data]) => ({ name, qty: data.qty, revenue: data.revenue }))
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 10)
    }

    if (topProducts.length === 0) {
      return { response: `No sales data in the last 30 days. Once you have sales, I can tell you what's selling well.`, escalated: false }
    }

    let msg = `📊 Top 10 Products (last 30 days):\n\n`
    for (let i = 0; i < topProducts.length; i++) {
      const p = topProducts[i]
      msg += `${i + 1}. ${p.name} — ${p.qty} sold, ${formatINR(p.revenue)}\n`
    }

    return { response: msg, escalated: false }
  } catch (e: any) {
    return { response: `I couldn't fetch the top products: ${String(e?.message || e).slice(0, 100)}`, escalated: false }
  }
}

// ─── Expiring items (per-vertical dispatch) ──────────────────────────────────

async function handleExpiringItems(ctx: R7ConversationContext): Promise<R7HandlerResult> {
  try {
    const businessType = ctx.businessType
    const thirtyDaysFromNow = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    const now = new Date()

    let expiring: Array<{ name: string; expiryDate: Date; quantityInStock: number }> = []

    if (businessType === "medical_store") {
      // Medical: MedDrug.expiryDate (drugs with batches)
      const medDrugs = await (db as any).medDrug?.findMany({
        where: {
          tenantId: ctx.tenantId,
          expiryDate: { lte: thirtyDaysFromNow, gte: now },
          isAvailable: true,
        },
        select: { name: true, expiryDate: true, stockQuantity: true, genericName: true },
        orderBy: { expiryDate: "asc" },
        take: 10,
      }).catch(() => []) ?? []
      expiring = (medDrugs as any[]).map((d) => ({
        name: `${d.name}${d.genericName ? ` (${d.genericName})` : ""}`,
        expiryDate: d.expiryDate,
        quantityInStock: d.stockQuantity,
      }))
    } else {
      // Retail / kirana / other: InventoryItem.expiryDate
      expiring = await db.inventoryItem.findMany({
        where: {
          tenantId: ctx.tenantId,
          expiryDate: { lte: thirtyDaysFromNow, gte: now },
          isAvailable: true,
        },
        select: { name: true, expiryDate: true, quantityInStock: true },
        orderBy: { expiryDate: "asc" },
        take: 10,
      })
    }

    if (expiring.length === 0) {
      return { response: `No items expiring in the next 30 days. ✅`, escalated: false }
    }

    let msg = `⚠️ Items expiring in 30 days:\n\n`
    for (const item of expiring) {
      const days = Math.ceil((item.expiryDate!.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
      msg += `  ${item.name}: ${days} days left (${item.quantityInStock} in stock)\n`
    }
    msg += `\nConsider discounting these to clear stock before expiry.`

    return { response: msg, escalated: false }
  } catch (e: any) {
    return { response: `I couldn't fetch expiring items: ${String(e?.message || e).slice(0, 100)}`, escalated: false }
  }
}

// ─── Profit margin ──────────────────────────────────────────────────────────────

async function handleProfitMargin(ctx: R7ConversationContext): Promise<R7HandlerResult> {
  try {
    const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1)
    const businessType = ctx.businessType
    let revenue = 0
    let cogs = 0

    if (businessType === "restaurant") {
      const restOrders = await (db as any).restOrder?.findMany({
        where: { tenantId: ctx.tenantId, createdAt: { gte: monthStart } },
        select: { totalAmount: true, items: true },
      }).catch(() => []) ?? []
      for (const o of (restOrders as any[])) {
        revenue += o.totalAmount || 0
        try {
          const items = JSON.parse(o.items || "[]")
          for (const item of items) {
            cogs += (item.recipeCostAtSaleTime || 0) * (item.quantity || 1)
          }
        } catch {}
      }
    } else {
      const orders = await db.orderEvent.findMany({
        where: { tenantId: ctx.tenantId, createdAt: { gte: monthStart }, status: { not: "cancelled" } },
        select: { totalAmount: true, items: true },
      })
      revenue = orders.reduce((sum, o) => sum + o.totalAmount, 0)
      for (const o of orders) {
        try {
          const items = JSON.parse(o.items || "[]")
          for (const item of items) {
            cogs += (item.cost || item.costPrice || (item.mrp || 0) * 0.8) * (item.quantity || 1)
          }
        } catch {}
      }
    }

    const profit = revenue - cogs
    const margin = revenue > 0 ? (profit / revenue) * 100 : 0

    let msg = `📊 Profit margin this month:\n`
    msg += `Revenue: ${formatINR(revenue)}\n`
    if (cogs > 0) {
      msg += `Est. COGS: ${formatINR(Math.round(cogs))}\n`
      msg += `Est. Profit: ${formatINR(Math.round(profit))}\n`
      msg += `Margin: ${margin.toFixed(1)}%\n`
    } else {
      msg += `Est. Profit: ${formatINR(Math.round(profit))}\n`
      msg += `Note: COGS not tracked for this vertical.\n`
    }
    msg += `\nNote: COGS is estimated from MRP. Check the dashboard → Reports for exact figures.`

    return { response: msg, escalated: false }
  } catch (e: any) {
    return { response: `I couldn't fetch the profit data: ${String(e?.message || e).slice(0, 100)}`, escalated: false }
  }
}

// ─── Churn risk ──────────────────────────────────────────────────────────────────

async function handleChurnRisk(ctx: R7ConversationContext): Promise<R7HandlerResult> {
  try {
    const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)

    const churned = await db.customer.findMany({
      where: {
        tenantId: ctx.tenantId,
        OR: [
          { lastVisitAt: { lt: ninetyDaysAgo } },
          { lastVisitAt: null, totalOrders: { gt: 0 } },
        ],
        totalOrders: { gt: 0 },
      },
      select: { name: true, phone: true, lastVisitAt: true, churnRiskScore: true, totalOrders: true },
      orderBy: { churnRiskScore: "desc" },
      take: 10,
    })

    if (churned.length === 0) {
      return { response: `No customers at churn risk. All your customers have visited recently. ✅`, escalated: false }
    }

    let msg = `⚠️ Customers at churn risk (${churned.length}):\n\n`
    for (let i = 0; i < churned.length; i++) {
      const c = churned[i]
      const displayName = redactName(c.name)
      const daysSince = c.lastVisitAt
        ? Math.floor((Date.now() - c.lastVisitAt.getTime()) / (24 * 60 * 60 * 1000))
        : 999
      msg += `${i + 1}. ${displayName} — ${daysSince} days since last visit (risk: ${Math.round(c.churnRiskScore)}%)\n`
    }
    msg += `\nReply "send winback" to create a winback campaign.`

    return { response: msg, escalated: false }
  } catch (e: any) {
    return { response: `I couldn't fetch churn data: ${String(e?.message || e).slice(0, 100)}`, escalated: false }
  }
}

// ─── Khaata aging (uses the new khata-analytics-service) ─────────────────────

async function handleKhaataAging(ctx: R7ConversationContext): Promise<R7HandlerResult> {
  try {
    // Use the new khata-analytics-service (created in this Phase 2 deep validation)
    const { getKhataAging, formatKhataAgingForWhatsApp } = await import("../kirana/khata-analytics-service")
    const agingData = await getKhataAging({ tenantId: ctx.tenantId })
    const msg = formatKhataAgingForWhatsApp(agingData)
    return { response: msg, escalated: false }
  } catch (e: any) {
    // Defensive fallback — manual computation if the analytics service is unavailable
    console.warn("[r7-insight] khata-analytics-service unavailable, using fallback:", e?.message || e)
    try {
      const customers = await db.customer.findMany({
        where: { tenantId: ctx.tenantId, khaataBalance: { gt: 0 } },
        select: { id: true, name: true, khaataBalance: true },
      })

      if (customers.length === 0) {
        return { response: `No khaata dues to analyze. ✅`, escalated: false }
      }

      const totalOutstanding = customers.reduce((s, c) => s + c.khaataBalance, 0)
      let msg = `🏦 Khaata aging (fallback):\n`
      msg += `Total outstanding: ${formatINR(totalOutstanding)}\n`
      msg += `Active khaata holders: ${customers.length}\n`
      msg += `\nDetailed aging buckets require the khaata analytics service. Top dues:\n`
      for (let i = 0; i < Math.min(5, customers.length); i++) {
        msg += `  ${i + 1}. ${redactName(customers[i].name)} — ${formatINR(customers[i].khaataBalance)}\n`
      }

      return { response: msg, escalated: false }
    } catch (fallbackErr: any) {
      return { response: `I couldn't fetch the khaata aging: ${String(fallbackErr?.message || fallbackErr).slice(0, 100)}`, escalated: false }
    }
  }
}

// ─── Cash flow (Phase 5) ──────────────────────────────────────────────────────

async function handleCashFlow(ctx: R7ConversationContext): Promise<R7HandlerResult> {
  // Cash flow forecasting requires the MSME cash flow forecast model (Phase 5)
  // For now, return a brief summary based on khaata + revenue
  try {
    const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1)
    const [orders, khaataCustomers] = await Promise.all([
      db.orderEvent.findMany({
        where: { tenantId: ctx.tenantId, createdAt: { gte: monthStart }, status: { not: "cancelled" } },
        select: { totalAmount: true, paymentStatus: true },
      }).catch(() => []),
      db.customer.findMany({
        where: { tenantId: ctx.tenantId, khaataBalance: { gt: 0 } },
        select: { khaataBalance: true },
      }).catch(() => []),
    ])

    const revenue = orders.reduce((s, o) => s + o.totalAmount, 0)
    const unpaidRevenue = orders.filter((o) => o.paymentStatus === "unpaid" || o.paymentStatus === "partial")
      .reduce((s, o) => s + o.totalAmount, 0)
    const khaataOutstanding = khaataCustomers.reduce((s, c) => s + c.khaataBalance, 0)

    let msg = `🏦 Cash flow this month:\n`
    msg += `Revenue (collected + pending): ${formatINR(revenue)}\n`
    if (unpaidRevenue > 0) msg += `Pending collection: ${formatINR(unpaidRevenue)}\n`
    if (khaataOutstanding > 0) msg += `Khaata outstanding: ${formatINR(khaataOutstanding)}\n`
    msg += `\nFull cash flow forecasting (with payables, payroll, taxes) is available after Phase 5.`

    return { response: msg, escalated: false }
  } catch (e: any) {
    return { response: `I couldn't fetch the cash flow data: ${String(e?.message || e).slice(0, 100)}`, escalated: false }
  }
}

// ─── Unstructured insight (LLM fallback) ──────────────────────────────────────

async function handleUnstructuredInsight(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  try {
    const { simpleChat } = await import("../ai")
    const { buildR7BriefingContext } = await import("./context-builder")
    const context = await buildR7BriefingContext(ctx.tenantId)

    const systemPrompt = `You are the Personal Assistant to a ${ctx.businessType} business owner. Answer their analytical question based on the business context. Keep it under 300 characters. Use ₹ for amounts. Do NOT include customer phone numbers — refer to customers by first name only.`

    const userPrompt = `Business context: ${JSON.stringify({
      businessName: context.businessName,
      yesterdayRevenue: context.yesterdayRevenue,
      yesterdayOrderCount: context.yesterdayOrderCount,
      khaataSummary: context.khaataSummary,
      topProducts: context.topProducts,
      churnRiskCustomers: context.churnRiskCustomers,
    })}\n\nOwner's question: ${params.message}`

    const response = await simpleChat(systemPrompt, userPrompt)
    return { response, escalated: false }
  } catch (e: any) {
    return {
      response: `I can provide insights on: top customers, best-selling products, expiring items, profit margin, churn risk, khaata aging, and cash flow. What would you like to analyze?`,
      escalated: false,
    }
  }
}
