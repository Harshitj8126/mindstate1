// src/lib/r7-assistant/query-handler.ts
//
// R7 Personal Assistant — Phase 2: Query Handler.
//
// Answers the owner's factual questions ("how much revenue this week?",
// "what's my stock status?", "GST कितना बकाया है?") by querying the
// R7 context builder (Phase 1B) + the vertical ERP.
//
// For structured queries (revenue, stock, khaata, customers, etc.), it
// dispatches to the relevant service directly (no LLM call — just a DB
// query). For unstructured queries ("how did my business do last Diwali?"),
// it falls back to an LLM call with the briefing context.
//
// ─── Per-vertical dispatch (Phase 2 Step 1.2) ──────────────────────────────
// The query handler dispatches the revenue / stock / customers / profit
// queries to different Prisma models based on `ctx.businessType`:
//   - retail / kirana:    OrderEvent + MarketplaceOrder (revenue),
//                         InventoryItem (stock), Customer (customers, khaata)
//   - restaurant:         RestOrder (revenue), RestInventory (stock),
//                         Customer (customers)
//   - salon:              SalonInvoice (revenue), SalonProduct (stock),
//                         SalonCustomer (customers)
//   - coaching:           CoachingFeeRecord (revenue), Customer (customers)
//   - msme / other:       UniversalInvoice (revenue), MsmeProduct / InventoryItem
//                         (stock), Customer (customers)
//
// ─── PII redaction (Phase 2 Do Not #3) ─────────────────────────────────────
// Owner-facing responses never show full customer phone numbers. The khaata
// query uses `redactName` + `redactPhone` for the top-dues list.

import { db } from "@/lib/db"
import { simpleChat } from "@/lib/ai"
import { formatINR } from "@/lib/kirana-upi"
import { buildR7BriefingContext } from "./context-builder"
import { getR7VerticalConfig } from "./vertical-configs"
import { redactName, redactPhone } from "./pii-redaction"
import type {
  R7ConversationContext,
  R7HandlerResult,
  R7HandleMessageParams,
  R7IntentDetectionResult,
} from "./types"

// ─── Time range helper ────────────────────────────────────────────────────────

function getTimeRange(message: string): { start: Date; end: Date; label: string } {
  const lower = message.toLowerCase()
  const now = new Date()

  if (lower.includes("today")) {
    const start = new Date(now)
    start.setHours(0, 0, 0, 0)
    return { start, end: now, label: "today" }
  }

  if (lower.includes("yesterday")) {
    const start = new Date(now)
    start.setDate(start.getDate() - 1)
    start.setHours(0, 0, 0, 0)
    const end = new Date(start)
    end.setHours(23, 59, 59, 999)
    return { start, end, label: "yesterday" }
  }

  if (lower.includes("week") || lower.includes("this week")) {
    const start = new Date(now)
    const dayOfWeek = start.getDay() // 0 = Sunday
    const diff = dayOfWeek === 0 ? 6 : dayOfWeek - 1 // Monday as start
    start.setDate(start.getDate() - diff)
    start.setHours(0, 0, 0, 0)
    return { start, end: now, label: "this week" }
  }

  if (lower.includes("month") || lower.includes("this month")) {
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0)
    return { start, end: now, label: "this month" }
  }

  // Default: today
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  return { start, end: now, label: "today" }
}

// ─── Main handler ────────────────────────────────────────────────────────────

export async function handleR7Query(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
  intentResult: R7IntentDetectionResult,
): Promise<R7HandlerResult> {
  const metric = intentResult.extractedEntities?.requestedMetric || detectMetricFromMessage(params.message)
  const { start, end, label } = getTimeRange(params.message)

  switch (metric) {
    case "revenue":
    case "sales":
      return await handleRevenueQuery(ctx, start, end, label)
    case "stock":
      return await handleStockQuery(ctx)
    case "khaata":
      return await handleKhaataQuery(ctx)
    case "gst":
      return await handleGstQuery(ctx)
    case "customers":
      return await handleCustomersQuery(ctx, start, end, label)
    case "profit":
      return await handleProfitQuery(ctx, start, end, label)
    default:
      // Unstructured → LLM fallback
      return await handleUnstructuredQuery(ctx, params)
  }
}

// ─── Metric detection from message (if intent detector didn't extract it) ────

function detectMetricFromMessage(message: string): string {
  const lower = message.toLowerCase()
  if (lower.includes("revenue") || lower.includes("sales") || lower.includes("बिक्री") || lower.includes("आमदनी")) return "revenue"
  if (lower.includes("stock") || lower.includes("inventory") || lower.includes("स्टॉक")) return "stock"
  if (lower.includes("khaata") || lower.includes("khata") || lower.includes("उधार") || lower.includes("बकाया")) return "khaata"
  if (lower.includes("gst") || lower.includes("tax") || lower.includes("कर")) return "gst"
  if (lower.includes("customer") || lower.includes("ग्राहक") || lower.includes("client")) return "customers"
  if (lower.includes("profit") || lower.includes("margin") || lower.includes("लाभ") || lower.includes("मुनाफा")) return "profit"
  return "revenue" // default
}

// ─── Revenue query (per-vertical dispatch) ───────────────────────────────────

async function handleRevenueQuery(
  ctx: R7ConversationContext,
  start: Date,
  end: Date,
  label: string,
): Promise<R7HandlerResult> {
  try {
    // Dispatch by businessType
    const businessType = ctx.businessType
    let posRevenue = 0
    let onlineRevenue = 0
    let orderCount = 0

    if (businessType === "restaurant") {
      // Restaurant: RestOrder (sum totalAmount)
      const restOrders = await (db as any).restOrder?.findMany({
        where: { tenantId: ctx.tenantId, createdAt: { gte: start, lte: end } },
        select: { totalAmount: true, paymentStatus: true },
      }).catch(() => []) ?? []
      const filtered = (restOrders as any[]).filter((o) => o.paymentStatus !== "refunded")
      posRevenue = filtered.reduce((sum: number, o: any) => sum + (o.totalAmount || 0), 0)
      orderCount = filtered.length
    } else if (businessType === "salon") {
      // Salon: SalonInvoice (sum grandTotal)
      const salonInvoices = await (db as any).salonInvoice?.findMany({
        where: { tenantId: ctx.tenantId, invoiceDate: { gte: start, lte: end } },
        select: { grandTotal: true, paymentStatus: true },
      }).catch(() => []) ?? []
      const filtered = (salonInvoices as any[]).filter((i) => i.paymentStatus !== "refunded")
      posRevenue = filtered.reduce((sum: number, i: any) => sum + (i.grandTotal || 0), 0)
      orderCount = filtered.length
    } else if (businessType === "coaching") {
      // Coaching: CoachingFeeRecord (sum amount, status=paid)
      const fees = await (db as any).coachingFeeRecord?.findMany({
        where: { tenantId: ctx.tenantId, paymentDate: { gte: start, lte: end }, status: "paid" },
        select: { amount: true },
      }).catch(() => []) ?? []
      posRevenue = (fees as any[]).reduce((sum: number, f: any) => sum + (f.amount || 0), 0)
      orderCount = fees.length
    } else if (businessType === "msme") {
      // MSME: UniversalInvoice (sum grandTotalPaise / 100)
      const invoices = await db.universalInvoice.findMany({
        where: { tenantId: ctx.tenantId, createdAt: { gte: start, lte: end }, status: { not: "cancelled" } },
        select: { grandTotalPaise: true },
      }).catch(() => [])
      posRevenue = invoices.reduce((sum, inv) => sum + (inv.grandTotalPaise || 0) / 100, 0)
      orderCount = invoices.length
    } else {
      // Retail / kirana / other: OrderEvent (sum totalAmount) + MarketplaceOrder (sum grandTotalPaise / 100)
      const [orderEvents, marketplaceOrders] = await Promise.all([
        db.orderEvent.findMany({
          where: {
            tenantId: ctx.tenantId,
            createdAt: { gte: start, lte: end },
            status: { not: "cancelled" },
          },
          select: { totalAmount: true },
        }),
        db.marketplaceOrder.findMany({
          where: {
            tenantId: ctx.tenantId,
            placedAt: { gte: start, lte: end },
            orderState: { notIn: ["cancelled_by_customer", "cancelled_by_merchant", "cancelled_by_system"] },
          },
          select: { grandTotalPaise: true },
        }).catch(() => []),
      ])
      posRevenue = orderEvents.reduce((sum, o) => sum + o.totalAmount, 0)
      onlineRevenue = marketplaceOrders.reduce((sum, o) => sum + (o.grandTotalPaise || 0) / 100, 0)
      orderCount = orderEvents.length + marketplaceOrders.length
    }

    const totalRevenue = posRevenue + onlineRevenue

    // New customers in the time range
    const newCustomers = await db.customer.count({
      where: { tenantId: ctx.tenantId, createdAt: { gte: start, lte: end } },
    }).catch(() => 0)

    const avgOrderValue = orderCount > 0 ? totalRevenue / orderCount : 0

    let msg = `💰 Revenue ${label}: ${formatINR(totalRevenue)}\n`
    msg += `📦 Orders: ${orderCount}\n`
    msg += `👥 New customers: ${newCustomers}\n`
    if (avgOrderValue > 0) {
      msg += `📊 Avg order value: ${formatINR(Math.round(avgOrderValue))}\n`
    }
    if (onlineRevenue > 0) {
      msg += `🛒 Online: ${formatINR(onlineRevenue)} | 🏪 POS: ${formatINR(posRevenue)}\n`
    }

    return { response: msg, escalated: false }
  } catch (e: any) {
    console.error("[r7-query] revenue query failed:", e?.message || e)
    return {
      response: `I couldn't fetch the revenue data: ${String(e?.message || e).slice(0, 100)}. Please try again.`,
      escalated: false,
    }
  }
}

// ─── Stock query (per-vertical dispatch) ──────────────────────────────────────

async function handleStockQuery(ctx: R7ConversationContext): Promise<R7HandlerResult> {
  try {
    const businessType = ctx.businessType
    let lowStock: Array<{ name: string; quantityInStock: number; unitOfMeasure: string | null }> = []
    let totalItems = 0

    if (businessType === "restaurant") {
      // Restaurant: RestInventory
      const restInv = await (db as any).restInventory?.findMany({
        where: { tenantId: ctx.tenantId, quantity: { lt: 5 } },
        select: { name: true, quantity: true, unit: true },
        orderBy: { quantity: "asc" },
        take: 10,
      }).catch(() => []) ?? []
      lowStock = (restInv as any[]).map((r) => ({
        name: r.name,
        quantityInStock: r.quantity,
        unitOfMeasure: r.unit,
      }))
      totalItems = await (db as any).restInventory?.count({ where: { tenantId: ctx.tenantId } }).catch(() => 0) ?? 0
    } else if (businessType === "salon") {
      // Salon: SalonProduct
      const salonProd = await (db as any).salonProduct?.findMany({
        where: { tenantId: ctx.tenantId, stockQuantity: { lt: 5 } },
        select: { name: true, stockQuantity: true, unit: true },
        orderBy: { stockQuantity: "asc" },
        take: 10,
      }).catch(() => []) ?? []
      lowStock = (salonProd as any[]).map((p) => ({
        name: p.name,
        quantityInStock: p.stockQuantity,
        unitOfMeasure: p.unit,
      }))
      totalItems = await (db as any).salonProduct?.count({ where: { tenantId: ctx.tenantId } }).catch(() => 0) ?? 0
    } else if (businessType === "medical_store") {
      // Medical: MedDrug
      const medDrugs = await (db as any).medDrug?.findMany({
        where: { tenantId: ctx.tenantId, stockQuantity: { lt: 10 }, isAvailable: true },
        select: { name: true, stockQuantity: true, form: true },
        orderBy: { stockQuantity: "asc" },
        take: 10,
      }).catch(() => []) ?? []
      lowStock = (medDrugs as any[]).map((d) => ({
        name: d.name,
        quantityInStock: d.stockQuantity,
        unitOfMeasure: d.form,
      }))
      totalItems = await (db as any).medDrug?.count({ where: { tenantId: ctx.tenantId, isAvailable: true } }).catch(() => 0) ?? 0
    } else if (businessType === "msme") {
      // MSME: MsmeProduct
      const msmeProd = await (db as any).msmeProduct?.findMany({
        where: { tenantId: ctx.tenantId, currentStock: { lt: 5 } },
        select: { name: true, currentStock: true, unit: true },
        orderBy: { currentStock: "asc" },
        take: 10,
      }).catch(() => []) ?? []
      lowStock = (msmeProd as any[]).map((p) => ({
        name: p.name,
        quantityInStock: p.currentStock,
        unitOfMeasure: p.unit,
      }))
      totalItems = await (db as any).msmeProduct?.count({ where: { tenantId: ctx.tenantId } }).catch(() => 0) ?? 0
    } else {
      // Retail / kirana / other: InventoryItem
      lowStock = await db.inventoryItem.findMany({
        where: { tenantId: ctx.tenantId, quantityInStock: { lt: 5 }, isAvailable: true },
        select: { name: true, quantityInStock: true, unitOfMeasure: true },
        orderBy: { quantityInStock: "asc" },
        take: 10,
      })
      totalItems = await db.inventoryItem.count({
        where: { tenantId: ctx.tenantId, isAvailable: true },
      }).catch(() => 0)
    }

    if (lowStock.length === 0) {
      return {
        response: `📦 Stock status: All good! ${totalItems} items in inventory, none below threshold. ✅`,
        escalated: false,
      }
    }

    let msg = `📦 Stock status: ${lowStock.length} items low (out of ${totalItems} total)\n\n`
    for (const item of lowStock.slice(0, 5)) {
      msg += `  ⚠️ ${item.name}: ${item.quantityInStock} ${item.unitOfMeasure || "units"} left\n`
    }
    if (lowStock.length > 5) {
      msg += `  ...and ${lowStock.length - 5} more\n`
    }
    msg += `\nReply "reorder" to place an order for low-stock items.`

    return { response: msg, escalated: false }
  } catch (e: any) {
    console.error("[r7-query] stock query failed:", e?.message || e)
    return {
      response: `I couldn't fetch the stock data: ${String(e?.message || e).slice(0, 100)}. Please try again.`,
      escalated: false,
    }
  }
}

// ─── Khaata query ─────────────────────────────────────────────────────────────

async function handleKhaataQuery(ctx: R7ConversationContext): Promise<R7HandlerResult> {
  try {
    const customers = await db.customer.findMany({
      where: { tenantId: ctx.tenantId, khaataBalance: { gt: 0 } },
      select: { name: true, phone: true, khaataBalance: true, creditLimit: true },
      orderBy: { khaataBalance: "desc" },
      take: 10,
    })

    const totalOutstanding = customers.reduce((sum, c) => sum + c.khaataBalance, 0)
    const totalCreditLimit = customers.reduce((sum, c) => sum + c.creditLimit, 0)

    if (customers.length === 0) {
      return {
        response: `🏦 Khaata status: No outstanding dues. All clear! 🎉`,
        escalated: false,
      }
    }

    let msg = `🏦 Khaata status:\n`
    msg += `Total outstanding: ${formatINR(totalOutstanding)}\n`
    msg += `Active khaata holders: ${customers.length}\n`
    msg += `Credit extended: ${formatINR(totalCreditLimit)}\n\n`
    msg += `Top dues:\n`
    for (let i = 0; i < Math.min(5, customers.length); i++) {
      const c = customers[i]
      // PII redaction — show only redacted name (no full phone)
      const displayName = redactName(c.name)
      msg += `  ${i + 1}. ${displayName} — ${formatINR(c.khaataBalance)}\n`
    }

    return { response: msg, escalated: false }
  } catch (e: any) {
    console.error("[r7-query] khaata query failed:", e?.message || e)
    return {
      response: `I couldn't fetch the khaata data: ${String(e?.message || e).slice(0, 100)}. Please try again.`,
      escalated: false,
    }
  }
}

// ─── GST query ────────────────────────────────────────────────────────────────

async function handleGstQuery(ctx: R7ConversationContext): Promise<R7HandlerResult> {
  try {
    // Compute GST due date (20th of next month)
    const now = new Date()
    const dueDate = new Date(now.getFullYear(), now.getMonth(), 20)
    if (dueDate < now) {
      dueDate.setMonth(dueDate.getMonth() + 1)
    }
    const daysUntilDue = Math.ceil((dueDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))

    let msg = `📋 GST status:\n`
    msg += `GSTR-3B due: ${dueDate.toLocaleDateString("en-IN")} (in ${daysUntilDue} days)\n`
    if (daysUntilDue <= 7) {
      msg += `⚠️ Due soon — please file before the deadline.\n`
    }

    // Try to compute current month's GST liability from invoices
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
    const invoices = await db.universalInvoice.findMany({
      where: { tenantId: ctx.tenantId, createdAt: { gte: monthStart } },
      select: { grandTotalPaise: true, cgstAmountPaise: true, sgstAmountPaise: true, igstAmountPaise: true },
    }).catch(() => [])

    if (invoices.length > 0) {
      const totalGst = invoices.reduce((sum, inv) => {
        return sum + (inv.cgstAmountPaise || 0) + (inv.sgstAmountPaise || 0) + (inv.igstAmountPaise || 0)
      }, 0) / 100
      msg += `GST liability this month: ${formatINR(totalGst)}\n`
      msg += `Invoices this month: ${invoices.length}\n`
    } else {
      // Fall back to OrderEvent — sum (totalAmount * 0.18) as an estimate for non-MSME verticals
      const orders = await db.orderEvent.findMany({
        where: { tenantId: ctx.tenantId, createdAt: { gte: monthStart }, status: { not: "cancelled" } },
        select: { totalAmount: true },
      }).catch(() => [])
      if (orders.length > 0) {
        const grossRevenue = orders.reduce((s, o) => s + o.totalAmount, 0)
        // GST estimate: 18% of (revenue / 1.18) — assumes revenue is GST-inclusive
        const estimatedGst = grossRevenue - (grossRevenue / 1.18)
        msg += `Est. GST liability this month: ${formatINR(Math.round(estimatedGst))} (based on ${orders.length} orders, assumes 18% GST inclusive)\n`
      }
    }

    return { response: msg, escalated: false }
  } catch (e: any) {
    console.error("[r7-query] GST query failed:", e?.message || e)
    return {
      response: `I couldn't fetch the GST data: ${String(e?.message || e).slice(0, 100)}. Please try again.`,
      escalated: false,
    }
  }
}

// ─── Customers query ──────────────────────────────────────────────────────────

async function handleCustomersQuery(
  ctx: R7ConversationContext,
  start: Date,
  end: Date,
  label: string,
): Promise<R7HandlerResult> {
  try {
    const businessType = ctx.businessType
    let total = 0
    let newCount = 0
    let churnedCount = 0

    if (businessType === "salon") {
      const [t, n] = await Promise.all([
        (db as any).salonCustomer?.count({ where: { tenantId: ctx.tenantId } }).catch(() => 0) ?? 0,
        (db as any).salonCustomer?.count({ where: { tenantId: ctx.tenantId, createdAt: { gte: start, lte: end } } }).catch(() => 0) ?? 0,
      ])
      total = t
      newCount = n
      // Churn risk for salon — use Customer (which has churnRiskScore even for salon customers)
      churnedCount = await db.customer.count({
        where: { tenantId: ctx.tenantId, churnRiskScore: { gte: 70 } },
      }).catch(() => 0)
    } else if (businessType === "coaching") {
      const [t, n] = await Promise.all([
        (db as any).coachingStudent?.count({ where: { tenantId: ctx.tenantId } }).catch(() => 0) ?? 0,
        (db as any).coachingStudent?.count({ where: { tenantId: ctx.tenantId, createdAt: { gte: start, lte: end } } }).catch(() => 0) ?? 0,
      ])
      total = t
      newCount = n
      churnedCount = 0 // Coaching has no churnRiskScore — students are active or inactive
    } else {
      // Retail / kirana / restaurant / msme / other: Customer
      ;[total, newCount, churnedCount] = await Promise.all([
        db.customer.count({ where: { tenantId: ctx.tenantId } }),
        db.customer.count({ where: { tenantId: ctx.tenantId, createdAt: { gte: start, lte: end } } }),
        db.customer.count({
          where: { tenantId: ctx.tenantId, churnRiskScore: { gte: 70 } },
        }),
      ])
    }

    let msg = `👥 Customers ${label}:\n`
    msg += `Total customers: ${total}\n`
    msg += `New customers: ${newCount}\n`
    msg += `High churn risk: ${churnedCount}\n`

    return { response: msg, escalated: false }
  } catch (e: any) {
    console.error("[r7-query] customers query failed:", e?.message || e)
    return {
      response: `I couldn't fetch the customer data: ${String(e?.message || e).slice(0, 100)}. Please try again.`,
      escalated: false,
    }
  }
}

// ─── Profit query ─────────────────────────────────────────────────────────────

async function handleProfitQuery(
  ctx: R7ConversationContext,
  start: Date,
  end: Date,
  label: string,
): Promise<R7HandlerResult> {
  try {
    const businessType = ctx.businessType
    let revenue = 0
    let cogs = 0

    if (businessType === "restaurant") {
      const restOrders = await (db as any).restOrder?.findMany({
        where: { tenantId: ctx.tenantId, createdAt: { gte: start, lte: end } },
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
    } else if (businessType === "salon") {
      const salonInvoices = await (db as any).salonInvoice?.findMany({
        where: { tenantId: ctx.tenantId, invoiceDate: { gte: start, lte: end } },
        select: { grandTotal: true, itemsJson: true },
      }).catch(() => []) ?? []
      for (const inv of (salonInvoices as any[])) {
        revenue += inv.grandTotal || 0
        try {
          const items = JSON.parse(inv.itemsJson || "[]")
          for (const item of items) {
            cogs += (item.cost || 0) * (item.qty || 1)
          }
        } catch {}
      }
    } else if (businessType === "coaching") {
      const fees = await (db as any).coachingFeeRecord?.findMany({
        where: { tenantId: ctx.tenantId, paymentDate: { gte: start, lte: end }, status: "paid" },
        select: { amount: true },
      }).catch(() => []) ?? []
      revenue = (fees as any[]).reduce((sum: number, f: any) => sum + (f.amount || 0), 0)
      // Coaching has no COGS — profit = revenue (services business)
      cogs = 0
    } else {
      // Retail / kirana / other: OrderEvent + items JSON
      const orders = await db.orderEvent.findMany({
        where: {
          tenantId: ctx.tenantId,
          createdAt: { gte: start, lte: end },
          status: { not: "cancelled" },
        },
        select: { totalAmount: true, items: true },
      })
      revenue = orders.reduce((sum, o) => sum + o.totalAmount, 0)
      for (const o of orders) {
        try {
          const items = JSON.parse(o.items || "[]")
          for (const item of items) {
            // Use costPrice if available, else 80% of mrp/lineTotal
            cogs += (item.cost || item.costPrice || (item.mrp || 0) * 0.8) * (item.quantity || 1)
          }
        } catch {}
      }
    }

    const profit = revenue - cogs
    const margin = revenue > 0 ? (profit / revenue) * 100 : 0

    let msg = `📊 Profit ${label}:\n`
    msg += `Revenue: ${formatINR(revenue)}\n`
    if (cogs > 0) {
      msg += `Est. COGS: ${formatINR(Math.round(cogs))}\n`
      msg += `Est. Profit: ${formatINR(Math.round(profit))}\n`
      msg += `Profit margin: ${margin.toFixed(1)}%\n`
    } else {
      msg += `Est. Profit: ${formatINR(Math.round(profit))}\n`
      msg += `Note: COGS not tracked for this vertical — profit = revenue.\n`
    }
    msg += `\nNote: COGS is estimated. For accurate figures, check the dashboard → Reports tab.`

    return { response: msg, escalated: false }
  } catch (e: any) {
    console.error("[r7-query] profit query failed:", e?.message || e)
    return {
      response: `I couldn't fetch the profit data: ${String(e?.message || e).slice(0, 100)}. Please try again.`,
      escalated: false,
    }
  }
}

// ─── Unstructured query (LLM fallback) ────────────────────────────────────────

async function handleUnstructuredQuery(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  try {
    const context = await buildR7BriefingContext(ctx.tenantId)
    const config = getR7VerticalConfig(ctx.businessType)

    const systemPrompt = `You are the Personal Assistant to a ${ctx.businessType} business owner. Answer their question based on the business context provided. If you don't know, say 'I'm not sure about that — let me check and get back to you.' Keep the response under 300 characters. Use ₹ for amounts. Do NOT include any customer phone numbers in your response — refer to customers by first name only.

${config.systemContext}`

    const userPrompt = `Business context: ${JSON.stringify({
      businessName: context.businessName,
      businessType: context.businessType,
      yesterdayRevenue: context.yesterdayRevenue,
      yesterdayOrderCount: context.yesterdayOrderCount,
      yesterdayNewCustomers: context.yesterdayNewCustomers,
      khaataSummary: context.khaataSummary,
      lowStockItems: context.lowStockItems,
      topProducts: context.topProducts,
      upcomingFestival: context.upcomingFestival,
    })}

Owner's question: ${params.message}`

    const response = await simpleChat(systemPrompt, userPrompt)
    return { response, escalated: false }
  } catch (e: any) {
    console.error("[r7-query] unstructured query LLM failed:", e?.message || e)
    return {
      response: `I'm not sure about that. I can help with: revenue, stock, khaata, GST, customers, profit, and business insights. What would you like to know?`,
      escalated: false,
    }
  }
}
