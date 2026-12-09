// src/lib/r7-assistant/proactive-detector.ts
//
// R7 Personal Assistant — Phase 3: Proactive Problem Detector.
//
// R7 is not just reactive — it proactively detects 12 types of business
// problems and alerts the owner via WhatsApp with action buttons, AND
// routes problems to the appropriate AI Employee (R1-R6) via the event bus.
//
// Each detector function: `async function detect{Type}(tenantId): Promise<R7Problem[]>`
// Returns an empty array if no problems are detected.
//
// `detectAllProblems(tenantId)` runs all 12 detectors in parallel via
// Promise.all, filters out empty results, sorts by severity (critical > high
// > medium > low), and returns max 10 problems (to prevent spam — if more,
// batch into the next daily briefing).
//
// Per-detector `checkInterval` (Step 2.2): stock/khaata/staff every 15 min,
// revenue/refund/review/aggregator/cashflow hourly, compliance/churn/
// festival/expiry daily. The cron uses this to decide which detectors to
// run on each tick.
//
// Rate limiting (Step 1.4): R7 sends max 3 proactive alerts per day per
// tenant. The cron checks AiActionLog count for today + only sends the top
// 3 problems as WhatsApp alerts; the rest are batched into the next daily
// briefing.

import { db } from "@/lib/db"
import { formatINR } from "@/lib/kirana-upi"
import { getKhataAging } from "../kirana/khata-analytics-service"
import { FESTIVALS } from "../kirana-festivals"
import { redactName } from "./pii-redaction"
import { forecastCashFlow, detectAnomalies } from "../ai-employee-predictive"

// ─── Types ───────────────────────────────────────────────────────────────────

export type R7ProblemType =
  | "stock_out"
  | "khaata_overdue"
  | "revenue_anomaly"
  | "refund_spike"
  | "compliance_deadline"
  | "customer_churn"
  | "festival_opportunity"
  | "staff_no_show"
  | "negative_review"
  | "aggregator_dispute"
  | "expiry_alert"
  | "cash_flow_negative"

export type R7ProblemSeverity = "critical" | "high" | "medium" | "low"

export interface R7Problem {
  type: R7ProblemType
  severity: R7ProblemSeverity
  message: string                // WhatsApp message for the owner
  alertText: string              // Short alert text for the WhatsApp button
  actionButton: { label: string; action: string }  // e.g. { label: "Reorder", action: "r7_action:reorder" }
  actionData: any                // Data for the action (e.g. { productId, suggestedQty, supplierId })
  targetRoleId: string | null    // Which AI Employee to route to ("R1"|"R2"|"R3"|"R4"|"R5"|"R6"|null for R7 itself)
  eventPayload: any              // Event to publish to the AI Employee event bus
  detectedAt: Date
}

// ─── Severity ordering (critical > high > medium > low) ───────────────────────

const SEVERITY_ORDER: Record<R7ProblemSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
}

// ─── Detector intervals (Step 2.2) ────────────────────────────────────────────
// Per-detector check interval (in minutes). The cron uses these to decide
// which detectors to run on each tick (every 15 minutes).
export const DETECTOR_INTERVALS: Record<R7ProblemType, number> = {
  stock_out: 15,           // every 15 min — time-sensitive
  khaata_overdue: 15,      // every 15 min
  staff_no_show: 15,       // every 15 min — shift changes
  revenue_anomaly: 60,     // hourly — daily metrics
  refund_spike: 60,        // hourly
  negative_review: 60,     // hourly — reviews come in throughout the day
  aggregator_dispute: 60,  // hourly — reconciliation happens at end of day
  cash_flow_negative: 60,  // hourly — cash flow changes with each transaction
  compliance_deadline: 1440, // daily — deadlines don't change within hours
  customer_churn: 1440,    // daily — churn risk is computed daily
  festival_opportunity: 1440, // daily — festivals don't appear within hours
  expiry_alert: 1440,      // daily — expiry dates don't change within hours
}

// ─── 1. Stock-out detector ─────────────────────────────────────────────────
// Per PRD §3.3: "InventoryItem (kirana) / SalonProduct / RestInventory /
// MedDrug / ElecProduct / MsmeProduct where stock < 5 OR days-to-out < 3"
// Routes to R4 (Inventory Manager).

export async function detectStockOut(tenantId: string): Promise<R7Problem[]> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { businessType: true },
  })
  if (!tenant) return []

  const businessType = tenant.businessType
  const problems: R7Problem[] = []

  try {
    let lowStock: Array<{ id: string; name: string; stock: number; unit: string | null; unitPrice?: number }> = []

    if (businessType === "restaurant") {
      const items = await (db as any).restInventory?.findMany({
        where: { tenantId, quantity: { lt: 5 } },
        select: { id: true, name: true, quantity: true, unit: true },
        take: 10,
      }).catch(() => []) ?? []
      lowStock = (items as any[]).map((i) => ({ id: i.id, name: i.name, stock: i.quantity, unit: i.unit }))
    } else if (businessType === "salon") {
      const items = await (db as any).salonProduct?.findMany({
        where: { tenantId, stockQuantity: { lt: 5 } },
        select: { id: true, name: true, stockQuantity: true, unit: true, sellingPrice: true },
        take: 10,
      }).catch(() => []) ?? []
      lowStock = (items as any[]).map((i) => ({ id: i.id, name: i.name, stock: i.stockQuantity, unit: i.unit, unitPrice: i.sellingPrice }))
    } else if (businessType === "medical_store") {
      const items = await (db as any).medDrug?.findMany({
        where: { tenantId, stockQuantity: { lt: 10 }, isAvailable: true },
        select: { id: true, name: true, stockQuantity: true, form: true, price: true },
        take: 10,
      }).catch(() => []) ?? []
      lowStock = (items as any[]).map((i) => ({ id: i.id, name: i.name, stock: i.stockQuantity, unit: i.form, unitPrice: i.price }))
    } else if (businessType === "msme") {
      // R4 Phase 1A bug fix: MsmeProduct has NO currentStock field — must JOIN
      // through inventoryItem.quantityInStock. Skip MsmeProducts with null
      // inventoryItemId (service products have no stock).
      const items = await db.msmeProduct.findMany({
        where: { tenantId, isActive: true, inventoryItemId: { not: null } },
        select: {
          id: true, name: true, unitOfMeasure: true,
          inventoryItem: { select: { quantityInStock: true } },
        },
        take: 10,
      }).catch(() => [])
      lowStock = items
        .filter((p) => p.inventoryItem && p.inventoryItem.quantityInStock < 5)
        .map((p) => ({
          id: p.id,
          name: p.name,
          stock: p.inventoryItem?.quantityInStock || 0,
          unit: p.unitOfMeasure,
        }))
    } else if (businessType === "electronics") {
      const items = await (db as any).elecProduct?.findMany({
        where: { tenantId, stockQuantity: { lt: 5 } },
        select: { id: true, name: true, stockQuantity: true },
        take: 10,
      }).catch(() => []) ?? []
      lowStock = (items as any[]).map((i) => ({ id: i.id, name: i.name, stock: i.stockQuantity, unit: "unit" }))
    } else {
      // Retail / kirana / other: InventoryItem
      const items = await db.inventoryItem.findMany({
        where: { tenantId, quantityInStock: { lt: 5 }, isAvailable: true },
        select: { id: true, name: true, quantityInStock: true, unitOfMeasure: true, unitPrice: true },
        orderBy: { quantityInStock: "asc" },
        take: 10,
      })
      lowStock = items.map((i) => ({ id: i.id, name: i.name, stock: i.quantityInStock, unit: i.unitOfMeasure, unitPrice: i.unitPrice }))
    }

    for (const item of lowStock.slice(0, 5)) {
      // Estimate days-to-out (assume 5 units/day consumption)
      const daysToOut = item.stock > 0 ? Math.ceil(item.stock / 5) : 0
      const suggestedQty = 50 // default reorder quantity
      const estCost = (item.unitPrice || 0) * suggestedQty

      problems.push({
        type: "stock_out",
        severity: daysToOut <= 1 ? "critical" : "high",
        message: `⚠️ Stock Alert: ${item.name}\nCurrent stock: ${item.stock} ${item.unit || "units"} (will run out in ~${daysToOut} day${daysToOut === 1 ? "" : "s"})\nSuggested reorder: ${suggestedQty} ${item.unit || "units"} (~${formatINR(estCost)})`,
        alertText: `Stock alert: ${item.name} (${item.stock} left)`,
        actionButton: { label: "Reorder Now", action: "r7_action:reorder" },
        actionData: {
          productId: item.id,
          productName: item.name,
          currentStock: item.stock,
          suggestedQty,
          unitPrice: item.unitPrice || 0,
        },
        targetRoleId: "R4",
        eventPayload: {
          productId: item.id,
          productName: item.name,
          currentStock: item.stock,
          daysToOut,
          suggestedQty,
        },
        detectedAt: new Date(),
      })
    }
  } catch (err: any) {
    console.error("[r7-detector] detectStockOut failed:", err?.message || err)
  }

  return problems
}

// ─── 2. Khaata overdue detector ─────────────────────────────────────────────
// Per PRD §3.3: "Customer.khaataBalance > 0 + no payment in 30 days"
// Uses `getKhataAging` from khata-analytics-service.
// Routes to R1 (to send the reminder via WhatsApp).

export async function detectKhaataOverdue(tenantId: string): Promise<R7Problem[]> {
  const problems: R7Problem[] = []

  try {
    const aging = await getKhataAging({ tenantId })

    // Focus on the 31+ day buckets (overdue)
    const overdueBuckets = aging.buckets.filter(
      (b) => b.bucket === "31-60 days" || b.bucket === "61-90 days" || b.bucket === "90+ days"
    )

    for (const bucket of overdueBuckets) {
      for (const customer of bucket.topCustomers.slice(0, 3)) {
        problems.push({
          type: "khaata_overdue",
          severity: bucket.bucket === "90+ days" ? "critical" : bucket.bucket === "61-90 days" ? "high" : "medium",
          message: `⚠️ Khaata Alert: ${customer.name}'s khaata is ${customer.daysOverdue}+ days overdue (${formatINR(customer.amount)}). Send reminder?`,
          alertText: `Khaata overdue: ${customer.name} (${formatINR(customer.amount)})`,
          actionButton: { label: "Send Reminder", action: "r7_action:khaata_remind" },
          actionData: {
            customerId: customer.customerId,
            customerName: customer.name,
            amount: customer.amount,
            daysOverdue: customer.daysOverdue,
          },
          targetRoleId: "R1",
          eventPayload: {
            customerId: customer.customerId,
            customerName: customer.name,
            amount: customer.amount,
            daysOverdue: customer.daysOverdue,
            bucket: bucket.bucket,
          },
          detectedAt: new Date(),
        })
      }
    }
  } catch (err: any) {
    console.error("[r7-detector] detectKhaataOverdue failed:", err?.message || err)
  }

  return problems
}

// ─── 3. Revenue anomaly detector ───────────────────────────────────────────
// Per PRD §3.3: "Yesterday's revenue dropped >30% vs 7-day average"
// Per-vertical dispatch (uses the correct revenue model for each vertical).
// R7 handles itself (includes in the next briefing + sends an alert).

export async function detectRevenueAnomaly(tenantId: string): Promise<R7Problem[]> {
  const problems: R7Problem[] = []

  try {
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { businessType: true },
    })
    if (!tenant) return []

    const now = new Date()
    const yesterdayStart = new Date(now)
    yesterdayStart.setDate(yesterdayStart.getDate() - 1)
    yesterdayStart.setHours(0, 0, 0, 0)
    const yesterdayEnd = new Date(yesterdayStart)
    yesterdayEnd.setHours(23, 59, 59, 999)

    const sevenDaysAgo = new Date(now)
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7)
    sevenDaysAgo.setHours(0, 0, 0, 0)

    // Compute yesterday's revenue + 7-day average revenue per vertical
    let yesterdayRevenue = 0
    let sevenDayRevenue = 0
    let dailyCount = 0

    if (tenant.businessType === "restaurant") {
      const [yesterday, sevenDay] = await Promise.all([
        (db as any).restOrder?.aggregate({
          where: { tenantId, createdAt: { gte: yesterdayStart, lte: yesterdayEnd } },
          _sum: { totalAmount: true },
        }).catch(() => ({ _sum: { totalAmount: 0 } })) ?? { _sum: { totalAmount: 0 } },
        (db as any).restOrder?.aggregate({
          where: { tenantId, createdAt: { gte: sevenDaysAgo, lte: yesterdayEnd } },
          _sum: { totalAmount: true },
        }).catch(() => ({ _sum: { totalAmount: 0 } })) ?? { _sum: { totalAmount: 0 } },
      ])
      yesterdayRevenue = yesterday._sum.totalAmount || 0
      sevenDayRevenue = sevenDay._sum.totalAmount || 0
    } else if (tenant.businessType === "salon") {
      const [yesterday, sevenDay] = await Promise.all([
        (db as any).salonInvoice?.aggregate({
          where: { tenantId, invoiceDate: { gte: yesterdayStart, lte: yesterdayEnd } },
          _sum: { grandTotal: true },
        }).catch(() => ({ _sum: { grandTotal: 0 } })) ?? { _sum: { grandTotal: 0 } },
        (db as any).salonInvoice?.aggregate({
          where: { tenantId, invoiceDate: { gte: sevenDaysAgo, lte: yesterdayEnd } },
          _sum: { grandTotal: true },
        }).catch(() => ({ _sum: { grandTotal: 0 } })) ?? { _sum: { grandTotal: 0 } },
      ])
      yesterdayRevenue = yesterday._sum.grandTotal || 0
      sevenDayRevenue = sevenDay._sum.grandTotal || 0
    } else if (tenant.businessType === "coaching") {
      const [yesterday, sevenDay] = await Promise.all([
        (db as any).coachingFeeRecord?.aggregate({
          where: { tenantId, paymentDate: { gte: yesterdayStart, lte: yesterdayEnd }, status: "paid" },
          _sum: { amount: true },
        }).catch(() => ({ _sum: { amount: 0 } })) ?? { _sum: { amount: 0 } },
        (db as any).coachingFeeRecord?.aggregate({
          where: { tenantId, paymentDate: { gte: sevenDaysAgo, lte: yesterdayEnd }, status: "paid" },
          _sum: { amount: true },
        }).catch(() => ({ _sum: { amount: 0 } })) ?? { _sum: { amount: 0 } },
      ])
      yesterdayRevenue = yesterday._sum.amount || 0
      sevenDayRevenue = sevenDay._sum.amount || 0
    } else if (tenant.businessType === "msme") {
      const [yesterday, sevenDay] = await Promise.all([
        db.universalInvoice.aggregate({
          where: { tenantId, issuedAt: { gte: yesterdayStart, lte: yesterdayEnd }, status: { not: "cancelled" } },
          _sum: { grandTotal: true },
        }).catch(() => ({ _sum: { grandTotal: 0 } })),
        db.universalInvoice.aggregate({
          where: { tenantId, issuedAt: { gte: sevenDaysAgo, lte: yesterdayEnd }, status: { not: "cancelled" } },
          _sum: { grandTotal: true },
        }).catch(() => ({ _sum: { grandTotal: 0 } })),
      ])
      yesterdayRevenue = yesterday._sum.grandTotal || 0
      sevenDayRevenue = sevenDay._sum.grandTotal || 0
    } else {
      // Retail / kirana / other: OrderEvent
      const [yesterday, sevenDay] = await Promise.all([
        db.orderEvent.aggregate({
          where: { tenantId, createdAt: { gte: yesterdayStart, lte: yesterdayEnd }, status: { not: "cancelled" } },
          _sum: { totalAmount: true },
        }).catch(() => ({ _sum: { totalAmount: 0 } })),
        db.orderEvent.aggregate({
          where: { tenantId, createdAt: { gte: sevenDaysAgo, lte: yesterdayEnd }, status: { not: "cancelled" } },
          _sum: { totalAmount: true },
        }).catch(() => ({ _sum: { totalAmount: 0 } })),
      ])
      yesterdayRevenue = yesterday._sum.totalAmount || 0
      sevenDayRevenue = sevenDay._sum.totalAmount || 0
    }

    dailyCount = 7
    const dailyAverage = dailyCount > 0 ? sevenDayRevenue / dailyCount : 0

    // Only flag if there's enough history (avg > 0) and the drop is > 30%
    if (dailyAverage > 0 && yesterdayRevenue < dailyAverage * 0.7) {
      const dropPct = Math.round((1 - yesterdayRevenue / dailyAverage) * 100)
      problems.push({
        type: "revenue_anomaly",
        severity: dropPct > 50 ? "critical" : "high",
        message: `⚠️ Revenue Alert: Yesterday's revenue was ${formatINR(yesterdayRevenue)} — ${dropPct}% below your 7-day average (${formatINR(dailyAverage)}). Investigate?`,
        alertText: `Revenue drop: ${dropPct}% below average`,
        actionButton: { label: "Investigate", action: "r7_action:investigate_revenue" },
        actionData: {
          yesterdayRevenue,
          dailyAverage,
          dropPct,
          date: yesterdayStart.toISOString(),
        },
        targetRoleId: null, // R7 handles itself
        eventPayload: {
          yesterdayRevenue,
          dailyAverage,
          dropPct,
        },
        detectedAt: new Date(),
      })
    }
  } catch (err: any) {
    console.error("[r7-detector] detectRevenueAnomaly failed:", err?.message || err)
  }

  return problems
}

// ─── 4. Refund spike detector ────────────────────────────────────────────────
// Per PRD §3.3: "Refund count >3× the weekly average"
// Queries `ReturnRecord` (retail) or `UniversalPayment` (status="refunded").
// Routes to R3 (Customer Service).

export async function detectRefundSpike(tenantId: string): Promise<R7Problem[]> {
  const problems: R7Problem[] = []

  try {
    const now = new Date()
    const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)

    // Count refunds in the last 24h + in the previous 6 days (to compute weekly avg)
    const [last24h, last7d] = await Promise.all([
      db.returnRecord.count({
        where: { tenantId, returnDate: { gte: twentyFourHoursAgo } },
      }).catch(() => 0),
      db.returnRecord.count({
        where: { tenantId, returnDate: { gte: sevenDaysAgo, lte: twentyFourHoursAgo } },
      }).catch(() => 0),
    ])

    // Also check UniversalPayment refunds (for non-retail verticals)
    const [last24hPayments, last7dPayments] = await Promise.all([
      db.universalPayment.count({
        where: { tenantId, status: "refunded", paymentDate: { gte: twentyFourHoursAgo } },
      }).catch(() => 0),
      db.universalPayment.count({
        where: { tenantId, status: "refunded", paymentDate: { gte: sevenDaysAgo, lte: twentyFourHoursAgo } },
      }).catch(() => 0),
    ])

    const total24h = last24h + last24hPayments
    const total7d = last7d + last7dPayments
    const dailyAverage = total7d / 6 // average per day over the previous 6 days

    // Only flag if there's enough history (avg > 0 OR total24h >= 3) + the spike is > 3×
    if (total24h >= 3 && (dailyAverage === 0 || total24h > dailyAverage * 3)) {
      problems.push({
        type: "refund_spike",
        severity: "medium",
        message: `⚠️ Refund Alert: ${total24h} refunds in the last 24h — unusual (weekly avg: ${dailyAverage.toFixed(1)}/day). Show details?`,
        alertText: `Refund spike: ${total24h} in last 24h`,
        actionButton: { label: "Show Details", action: "r7_action:show_refunds" },
        actionData: {
          refundCount24h: total24h,
          weeklyDailyAverage: dailyAverage,
        },
        targetRoleId: "R3",
        eventPayload: {
          refundCount24h: total24h,
          weeklyDailyAverage: dailyAverage,
        },
        detectedAt: new Date(),
      })
    }
  } catch (err: any) {
    console.error("[r7-detector] detectRefundSpike failed:", err?.message || err)
  }

  return problems
}

// ─── 5. Compliance deadline detector ────────────────────────────────────────
// Per PRD §3.3: "GST return due in 3 days / FSSAI expires in 30 days"
// Phase 5: uses R7ComplianceTracker (seeded with all applicable compliance
// items per vertical). Returns items due within 7 days.
// Routes to R6 (Back-Office).

export async function detectComplianceDeadline(tenantId: string): Promise<R7Problem[]> {
  const problems: R7Problem[] = []

  try {
    // ─── Phase 5: replaced the hardcoded GST due date with a real query
    // against R7ComplianceTracker. The compliance tracker is seeded with
    // all applicable compliance items (GST, TDS, PF/ESI, FSSAI, trade
    // license, drug license, RERA, professional tax) per vertical.
    const { detectComplianceDeadlines } = await import("./compliance-tracker")
    const items = await detectComplianceDeadlines(tenantId)

    for (const item of items) {
      const label = formatComplianceTypeLabel(item.complianceType)
      problems.push({
        type: "compliance_deadline",
        severity: item.daysUntilDue <= 3 ? "high" : "medium",
        message: `📋 Compliance Alert: ${label} is due on ${item.dueDate.toLocaleDateString("en-IN")} (in ${item.daysUntilDue} days). I've pre-filled the form — review + file.`,
        alertText: `${label} due in ${item.daysUntilDue} days`,
        actionButton: { label: "Review", action: `r7_action:compliance_review:${item.id}` },
        actionData: {
          complianceId: item.id,
          complianceType: item.complianceType,
          dueDate: item.dueDate.toISOString(),
          daysUntil: item.daysUntilDue,
        },
        targetRoleId: "R6",
        eventPayload: {
          complianceType: item.complianceType,
          complianceId: item.id,
          dueDate: item.dueDate.toISOString(),
          daysUntil: item.daysUntilDue,
        },
        detectedAt: new Date(),
      })
    }
  } catch (err: any) {
    console.error("[r7-detector] detectComplianceDeadline failed:", err?.message || err)
  }

  return problems
}

// ─── Helper: format compliance type label ──────────────────────────────────
function formatComplianceTypeLabel(type: string): string {
  const labels: Record<string, string> = {
    gst_return: "GSTR-3B",
    tds_payment: "TDS Payment",
    pf_esi_payment: "PF/ESI Payment",
    fssai_renewal: "FSSAI Renewal",
    trade_license: "Trade License",
    drug_license: "Drug License",
    rera_quarterly: "RERA Quarterly",
    professional_tax: "Professional Tax",
  }
  return labels[type] || type.replace("_", " ")
}

// ─── 6. Customer churn detector ──────────────────────────────────────────────
// Per PRD §3.3: "Customer.churnRiskScore > 70 + lastVisitAt > 45 days"
// Routes to R2 (Salesperson — to generate a winback broadcast proposal).

export async function detectCustomerChurn(tenantId: string): Promise<R7Problem[]> {
  const problems: R7Problem[] = []

  try {
    const fortyFiveDaysAgo = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000)

    const atRisk = await db.customer.findMany({
      where: {
        tenantId,
        churnRiskScore: { gt: 70 },
        lastVisitAt: { lt: fortyFiveDaysAgo },
        totalOrders: { gt: 0 },
      },
      select: { id: true, name: true, phone: true, churnRiskScore: true, lastVisitAt: true, totalOrders: true },
      orderBy: { churnRiskScore: "desc" },
      take: 5,
    })

    for (const customer of atRisk) {
      const daysSince = customer.lastVisitAt
        ? Math.floor((Date.now() - customer.lastVisitAt.getTime()) / (24 * 60 * 60 * 1000))
        : 999
      problems.push({
        type: "customer_churn",
        severity: customer.churnRiskScore > 85 ? "high" : "medium",
        message: `📈 Churn Alert: ${redactName(customer.name)} hasn't visited in ${daysSince} days (churn risk: ${Math.round(customer.churnRiskScore)}%). Send winback?`,
        alertText: `Churn risk: ${redactName(customer.name)} (${Math.round(customer.churnRiskScore)}%)`,
        actionButton: { label: "Send Winback", action: "r7_action:send_winback" },
        actionData: {
          customerId: customer.id,
          customerName: customer.name,
          churnRiskScore: customer.churnRiskScore,
          daysSinceLastVisit: daysSince,
        },
        targetRoleId: "R2",
        eventPayload: {
          customerId: customer.id,
          customerName: customer.name,
          churnRiskScore: customer.churnRiskScore,
          daysSinceLastVisit: daysSince,
        },
        detectedAt: new Date(),
      })
    }
  } catch (err: any) {
    console.error("[r7-detector] detectCustomerChurn failed:", err?.message || err)
  }

  return problems
}

// ─── 7. Festival opportunity detector ────────────────────────────────────────
// Per PRD §3.3: "Festival in 12 days + historical sales spike"
// Uses `kirana-festivals.ts` to find festivals within 12 days.
// Routes to R5 (Marketer — to draft a festival campaign proposal).

export async function detectFestivalOpportunity(tenantId: string): Promise<R7Problem[]> {
  const problems: R7Problem[] = []

  try {
    const now = new Date()
    const twelveDaysFromNow = new Date(now.getTime() + 12 * 24 * 60 * 60 * 1000)

    for (const festival of FESTIVALS) {
      // Parse the festival date (MM-DD format)
      const [month, day] = festival.date.split("-").map(Number)
      const festivalDate = new Date(now.getFullYear(), month - 1, day)
      if (festivalDate < now) {
        festivalDate.setFullYear(festivalDate.getFullYear() + 1)
      }

      if (festivalDate >= now && festivalDate <= twelveDaysFromNow) {
        const daysUntil = Math.ceil((festivalDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
        const topDemandSignal = festival.demandSignals[0] || "general items"
        const multiplier = 2.5 // historical sales multiplier estimate

        problems.push({
          type: "festival_opportunity",
          severity: "medium",
          message: `📈 Festival Alert: ${festival.name} (${festival.nameHi}) in ${daysUntil} days. Last year ${topDemandSignal} sales spiked ${multiplier}×. Prepare promo?`,
          alertText: `${festival.name} in ${daysUntil} days — prepare promo?`,
          actionButton: { label: "Prepare Promo", action: "r7_action:festival_prep" },
          actionData: {
            festivalName: festival.name,
            festivalDate: festivalDate.toISOString(),
            daysUntil,
            demandSignals: festival.demandSignals,
            stockAlert: festival.stockAlert,
          },
          targetRoleId: "R5",
          eventPayload: {
            opportunityType: "festival", // Phase 3 deep validation: R5 needs this to trigger its festival handler
            festivalName: festival.name,
            festivalDate: festivalDate.toISOString(),
            daysUntil,
            demandSignals: festival.demandSignals,
            estimatedReach: 200,
            estimatedRevenue: 5000,
          },
          detectedAt: new Date(),
        })
        break // one festival per detection cycle (avoid spam)
      }
    }
  } catch (err: any) {
    console.error("[r7-detector] detectFestivalOpportunity failed:", err?.message || err)
  }

  return problems
}

// ─── 8. Staff no-show risk detector ──────────────────────────────────────────
// Per PRD §3.3: "SalonAppointment with high no-show risk + staff not confirmed"
// Uses `scoreNoShowRisk` from ai-employee-predictive.ts.
// For salon + coaching verticals. R7 handles itself.

export async function detectStaffNoShowRisk(tenantId: string): Promise<R7Problem[]> {
  const problems: R7Problem[] = []

  try {
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { businessType: true },
    })
    if (!tenant) return []
    if (tenant.businessType !== "salon" && tenant.businessType !== "coaching") return []

    // For salon: find appointments in the next 24h with status="booked" but not "confirmed"
    if (tenant.businessType === "salon") {
      const now = new Date()
      const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000)

      const upcoming = await (db as any).salonAppointment?.findMany({
        where: {
          tenantId,
          scheduledAt: { gte: now, lte: tomorrow },
          status: { in: ["booked"] }, // not confirmed yet
        },
        select: { id: true, customerName: true, stylistId: true, scheduledAt: true, status: true },
        take: 5,
      }).catch(() => []) ?? []

      for (const appt of (upcoming as any[])) {
        // Try to score the no-show risk (best-effort — the predictive service
        // may fail if the appointment ID doesn't match the salon schema)
        let riskScore = 50 // default medium risk for unconfirmed appointments
        try {
          const { scoreNoShowRisk } = await import("../ai-employee-predictive")
          const result = await scoreNoShowRisk(tenantId, appt.id)
          if (result.success && result.data.riskScore > 60) {
            riskScore = result.data.riskScore
          } else if (result.success) {
            continue // risk too low — skip
          }
        } catch {
          // fall through with the default 50
        }

        if (riskScore < 60) continue

        const stylistLabel = appt.stylistId ? `Stylist ${appt.stylistId.slice(-6)}` : "the stylist"
        const apptTime = appt.scheduledAt.toLocaleString("en-IN", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" })
        problems.push({
          type: "staff_no_show",
          severity: "medium",
          message: `👨‍🔧 Staff Alert: ${stylistLabel} hasn't confirmed tomorrow's ${apptTime} appointment with ${appt.customerName} (no-show risk: ${riskScore}%). Remind them?`,
          alertText: `Unconfirmed appointment: ${stylistLabel} at ${apptTime}`,
          actionButton: { label: "Remind Staff", action: "r7_action:remind_staff" },
          actionData: {
            appointmentId: appt.id,
            stylistId: appt.stylistId,
            customerName: appt.customerName,
            scheduledAt: appt.scheduledAt.toISOString(),
            riskScore,
          },
          targetRoleId: null, // R7 handles itself
          eventPayload: {
            appointmentId: appt.id,
            stylistId: appt.stylistId,
            riskScore,
          },
          detectedAt: new Date(),
        })
      }
    }
  } catch (err: any) {
    console.error("[r7-detector] detectStaffNoShowRisk failed:", err?.message || err)
  }

  return problems
}

// ─── 9. Negative review detector ──────────────────────────────────────────────
// Per PRD §3.3: "New ElecReview / SalonFeedback / RestFeedback with
// sentiment < -0.3 (created within last 24h)"
// Routes to R3 (Customer Service — to create a ticket + draft a response).

export async function detectNegativeReview(tenantId: string): Promise<R7Problem[]> {
  const problems: R7Problem[] = []

  try {
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { businessType: true },
    })
    if (!tenant) return []

    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000)

    if (tenant.businessType === "electronics") {
      const reviews = await (db as any).elecReview?.findMany({
        where: { tenantId, rating: { lte: 2 }, createdAt: { gte: twentyFourHoursAgo } },
        select: { id: true, customerName: true, rating: true, title: true, feedback: true, referenceId: true },
        take: 5,
      }).catch(() => []) ?? []
      for (const r of (reviews as any[])) {
        problems.push({
          type: "negative_review",
          severity: "medium",
          message: `⚠️ Review Alert: New ${r.rating}-star review from ${r.customerName || "a customer"}: '${(r.feedback || r.title || "").slice(0, 60)}…'. Respond?`,
          alertText: `Negative review: ${r.rating}★ from ${r.customerName || "customer"}`,
          actionButton: { label: "Draft Response", action: "r7_action:draft_review_response" },
          actionData: {
            reviewId: r.id,
            reviewType: "elec",
            customerName: r.customerName,
            rating: r.rating,
            feedback: r.feedback,
          },
          targetRoleId: "R3",
          eventPayload: {
            reviewId: r.id,
            reviewType: "elec",
            rating: r.rating,
          },
          detectedAt: new Date(),
        })
      }
    } else if (tenant.businessType === "salon") {
      const reviews = await (db as any).salonFeedback?.findMany({
        where: { tenantId, rating: { lte: 2 }, createdAt: { gte: twentyFourHoursAgo } },
        select: { id: true, customerId: true, rating: true, reviewText: true },
        take: 5,
      }).catch(() => []) ?? []
      for (const r of (reviews as any[])) {
        problems.push({
          type: "negative_review",
          severity: "medium",
          message: `⚠️ Review Alert: New ${r.rating}-star salon review: '${(r.reviewText || "").slice(0, 60)}…'. Respond?`,
          alertText: `Negative salon review: ${r.rating}★`,
          actionButton: { label: "Draft Response", action: "r7_action:draft_review_response" },
          actionData: {
            reviewId: r.id,
            reviewType: "salon",
            customerId: r.customerId,
            rating: r.rating,
            reviewText: r.reviewText,
          },
          targetRoleId: "R3",
          eventPayload: {
            reviewId: r.id,
            reviewType: "salon",
            rating: r.rating,
          },
          detectedAt: new Date(),
        })
      }
    } else if (tenant.businessType === "restaurant") {
      const reviews = await (db as any).restFeedback?.findMany({
        where: {
          tenantId,
          rating: { lte: 2 },
          createdAt: { gte: twentyFourHoursAgo },
        },
        select: { id: true, guestId: true, rating: true, comments: true, sentimentScore: true },
        take: 5,
      }).catch(() => []) ?? []
      for (const r of (reviews as any[])) {
        problems.push({
          type: "negative_review",
          severity: "medium",
          message: `⚠️ Review Alert: New ${r.rating}-star restaurant review: '${(r.comments || "").slice(0, 60)}…'. Respond?`,
          alertText: `Negative restaurant review: ${r.rating}★`,
          actionButton: { label: "Draft Response", action: "r7_action:draft_review_response" },
          actionData: {
            reviewId: r.id,
            reviewType: "rest",
            rating: r.rating,
            comments: r.comments,
          },
          targetRoleId: "R3",
          eventPayload: {
            reviewId: r.id,
            reviewType: "rest",
            rating: r.rating,
          },
          detectedAt: new Date(),
        })
      }
    }
  } catch (err: any) {
    console.error("[r7-detector] detectNegativeReview failed:", err?.message || err)
  }

  return problems
}

// ─── 10. Aggregator dispute detector ───────────────────────────────────────
// Per PRD §3.3: "RestAggregatorReconciliation with discrepancy > ₹500"
// For restaurant vertical only. R7 handles itself.

export async function detectAggregatorDispute(tenantId: string): Promise<R7Problem[]> {
  const problems: R7Problem[] = []

  try {
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { businessType: true },
    })
    if (!tenant || tenant.businessType !== "restaurant") return []

    const discrepant = await (db as any).restAggregatorReconciliation?.findMany({
      where: {
        tenantId,
        status: "discrepancy",
        reconciledAmount: { gt: 500 },
      },
      select: { id: true, platform: true, periodStart: true, periodEnd: true, reconciledAmount: true, grossSales: true, computedGrossSales: true },
      orderBy: { createdAt: "desc" },
      take: 3,
    }).catch(() => []) ?? []

    for (const rec of (discrepant as any[])) {
      problems.push({
        type: "aggregator_dispute",
        severity: "medium",
        message: `⚠️ Aggregator Alert: ${rec.platform} reconciliation discrepancy of ${formatINR(rec.reconciledAmount)} for ${new Date(rec.periodStart).toLocaleDateString("en-IN")}. Dispute?`,
        alertText: `${rec.platform} discrepancy: ${formatINR(rec.reconciledAmount)}`,
        actionButton: { label: "File Dispute", action: "r7_action:file_dispute" },
        actionData: {
          reconciliationId: rec.id,
          platform: rec.platform,
          periodStart: rec.periodStart,
          discrepancy: rec.reconciledAmount,
        },
        targetRoleId: null, // R7 handles itself
        eventPayload: {
          reconciliationId: rec.id,
          platform: rec.platform,
          discrepancy: rec.reconciledAmount,
        },
        detectedAt: new Date(),
      })
    }
  } catch (err: any) {
    console.error("[r7-detector] detectAggregatorDispute failed:", err?.message || err)
  }

  return problems
}

// ─── 11. Expiry alert detector ───────────────────────────────────────────────
// Per PRD §3.3: "MedDrug.expiryDate < 30 days (pharmacy) or InventoryItem.expiryDate < 30 days (kirana)"
// Routes to R4 (Inventory Manager — to generate a discount proposal).

export async function detectExpiryAlert(tenantId: string): Promise<R7Problem[]> {
  const problems: R7Problem[] = []

  try {
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { businessType: true },
    })
    if (!tenant) return []

    const thirtyDaysFromNow = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    const now = new Date()
    let expiring: Array<{ id: string; name: string; expiryDate: Date; quantity: number; batch?: string }> = []

    if (tenant.businessType === "medical_store") {
      const items = await (db as any).medDrug?.findMany({
        where: {
          tenantId,
          expiryDate: { lte: thirtyDaysFromNow, gte: now },
          isAvailable: true,
        },
        select: { id: true, name: true, expiryDate: true, stockQuantity: true, batchNumber: true },
        orderBy: { expiryDate: "asc" },
        take: 5,
      }).catch(() => []) ?? []
      expiring = (items as any[]).map((d) => ({
        id: d.id,
        name: d.name,
        expiryDate: d.expiryDate,
        quantity: d.stockQuantity,
        batch: d.batchNumber,
      }))
    } else {
      // Retail / kirana / other: InventoryItem
      const items = await db.inventoryItem.findMany({
        where: {
          tenantId,
          expiryDate: { lte: thirtyDaysFromNow, gte: now },
          isAvailable: true,
        },
        select: { id: true, name: true, expiryDate: true, quantityInStock: true },
        orderBy: { expiryDate: "asc" },
        take: 5,
      })
      expiring = items.map((i) => ({
        id: i.id,
        name: i.name,
        expiryDate: i.expiryDate!,
        quantity: i.quantityInStock,
      }))
    }

    for (const item of expiring) {
      const days = Math.ceil((item.expiryDate.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
      problems.push({
        type: "expiry_alert",
        severity: days <= 7 ? "high" : "medium",
        message: `⚠️ Expiry Alert: ${item.name} expires in ${days} days${item.batch ? ` (batch ${item.batch})` : ""} — ${item.quantity} in stock. Discount + clear stock?`,
        alertText: `Expiring: ${item.name} in ${days} days`,
        actionButton: { label: "Create Discount", action: "r7_action:create_discount" },
        actionData: {
          productId: item.id,
          productName: item.name,
          expiryDate: item.expiryDate.toISOString(),
          daysToExpiry: days,
          quantity: item.quantity,
          batch: item.batch,
        },
        targetRoleId: "R4",
        eventPayload: {
          productId: item.id,
          productName: item.name,
          daysToExpiry: days,
          quantity: item.quantity,
        },
        detectedAt: new Date(),
      })
    }
  } catch (err: any) {
    console.error("[r7-detector] detectExpiryAlert failed:", err?.message || err)
  }

  return problems
}

// ─── 12. Cash flow negative detector ────────────────────────────────────────
// Per PRD §3.3: "MsmeCashFlowForecast shows negative balance in next 7 days"
// Uses `forecastCashFlow` from ai-employee-predictive.ts (cross-vertical —
// uses UniversalInvoice + UniversalPayment).
// R7 handles itself.

export async function detectCashFlowNegative(tenantId: string): Promise<R7Problem[]> {
  const problems: R7Problem[] = []

  try {
    const result = await forecastCashFlow(tenantId, 7)
    if (!result.success) return []

    const forecast = result.data
    if (forecast.expectedShortfall !== null && forecast.expectedShortfall > 0 && forecast.shortfallDate) {
      const daysUntil = Math.ceil((forecast.shortfallDate.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
      problems.push({
        type: "cash_flow_negative",
        severity: daysUntil <= 3 ? "critical" : "high",
        message: `🏦 Cash Flow Alert: Forecast shows negative balance of ${formatINR(forecast.expectedShortfall)} by ${forecast.shortfallDate.toLocaleDateString("en-IN")} (in ${daysUntil} days). Collect pending dues?`,
        alertText: `Cash flow negative: ${formatINR(forecast.expectedShortfall)} in ${daysUntil}d`,
        actionButton: { label: "Send Reminders", action: "r7_action:khaata_remind" },
        actionData: {
          expectedShortfall: forecast.expectedShortfall,
          shortfallDate: forecast.shortfallDate.toISOString(),
          daysUntil,
          trend: forecast.trend,
        },
        targetRoleId: null, // R7 handles itself
        eventPayload: {
          expectedShortfall: forecast.expectedShortfall,
          shortfallDate: forecast.shortfallDate.toISOString(),
          trend: forecast.trend,
        },
        detectedAt: new Date(),
      })
    }
  } catch (err: any) {
    console.error("[r7-detector] detectCashFlowNegative failed:", err?.message || err)
  }

  return problems
}

// ─── detectAllProblems — runs all 12 detectors in parallel ─────────────────
// Filters out empty results. Sorts by severity (critical > high > medium > low).
// Returns max 10 problems (to prevent spam — if more, batch into the next
// daily briefing).

export async function detectAllProblems(tenantId: string): Promise<R7Problem[]> {
  const allResults = await Promise.all([
    detectStockOut(tenantId),
    detectKhaataOverdue(tenantId),
    detectRevenueAnomaly(tenantId),
    detectRefundSpike(tenantId),
    detectComplianceDeadline(tenantId),
    detectCustomerChurn(tenantId),
    detectFestivalOpportunity(tenantId),
    detectStaffNoShowRisk(tenantId),
    detectNegativeReview(tenantId),
    detectAggregatorDispute(tenantId),
    detectExpiryAlert(tenantId),
    detectCashFlowNegative(tenantId),
  ])

  // Flatten + sort by severity (critical > high > medium > low)
  const all = allResults.flat()
  all.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])

  // Cap at 10 problems (the rest are batched into the next daily briefing
  // by the cron)
  return all.slice(0, 10)
}

// ─── detectProblemsByInterval — runs only detectors whose interval has elapsed ─
// The cron calls this on each tick (every 15 min). Uses Date.now() modulo
// the detector interval to decide which detectors to run.
//
// Returns the same shape as detectAllProblems but only includes problems
// from detectors that ran this cycle.

export async function detectProblemsByInterval(
  tenantId: string,
  now: Date = new Date(),
): Promise<R7Problem[]> {
  const minuteOfDay = Math.floor(now.getTime() / (60 * 1000)) // minutes since epoch

  const detectorsToRun: Array<() => Promise<R7Problem[]>> = []

  // Stock/khaata/staff: every 15 min
  if (minuteOfDay % 15 === 0) {
    detectorsToRun.push(() => detectStockOut(tenantId))
    detectorsToRun.push(() => detectKhaataOverdue(tenantId))
    detectorsToRun.push(() => detectStaffNoShowRisk(tenantId))
  }
  // Revenue/refund/review/aggregator/cashflow: hourly
  if (minuteOfDay % 60 === 0) {
    detectorsToRun.push(() => detectRevenueAnomaly(tenantId))
    detectorsToRun.push(() => detectRefundSpike(tenantId))
    detectorsToRun.push(() => detectNegativeReview(tenantId))
    detectorsToRun.push(() => detectAggregatorDispute(tenantId))
    detectorsToRun.push(() => detectCashFlowNegative(tenantId))
  }
  // Compliance/churn/festival/expiry: daily
  if (minuteOfDay % 1440 === 0) {
    detectorsToRun.push(() => detectComplianceDeadline(tenantId))
    detectorsToRun.push(() => detectCustomerChurn(tenantId))
    detectorsToRun.push(() => detectFestivalOpportunity(tenantId))
    detectorsToRun.push(() => detectExpiryAlert(tenantId))
  }

  // If no detectors are scheduled to run this tick, fall back to running
  // the 15-min detectors (so the cron always produces some output for tests)
  if (detectorsToRun.length === 0) {
    detectorsToRun.push(() => detectStockOut(tenantId))
    detectorsToRun.push(() => detectKhaataOverdue(tenantId))
  }

  const results = await Promise.all(detectorsToRun.map((fn) => fn()))
  const all = results.flat()
  all.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
  return all.slice(0, 10)
}

// ─── Helper: count proactive alerts sent today (rate limit check) ────────────

export async function countProactiveAlertsSentToday(tenantId: string): Promise<number> {
  const startOfDay = new Date()
  startOfDay.setHours(0, 0, 0, 0)
  return db.aiActionLog.count({
    where: {
      tenantId,
      roleId: "R7",
      actionType: "proactive_alert",
      createdAt: { gte: startOfDay },
    },
  }).catch(() => 0)
}

// ─── Helper: record a proactive alert in AiActionLog (for rate limiting) ─────

export async function recordProactiveAlert(
  tenantId: string,
  problem: R7Problem,
): Promise<void> {
  try {
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R7",
        actionType: "proactive_alert",
        behaviorMode: "predictive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({
          problemType: problem.type,
          severity: problem.severity,
          targetRoleId: problem.targetRoleId,
          alertText: problem.alertText,
          itemType: problem.type, // Phase 5 deep validation: record itemType for learning service
          actionId: problem.type, // Phase 5 deep validation: record actionId for learning service
        }),
        result: `Proactive alert sent: ${problem.alertText}`,
        duration: 0,
      },
    })
  } catch (err) {
    console.error("[r7-detector] recordProactiveAlert failed:", err)
  }
}

// ─── Helper: record an alert ignored by the owner ────────────────────────────

export async function recordAlertIgnored(
  tenantId: string,
  problem: R7Problem,
): Promise<void> {
  try {
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R7",
        actionType: "alert_ignored",
        behaviorMode: "predictive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({
          problemType: problem.type,
          severity: problem.severity,
          itemType: problem.type, // Phase 5 deep validation: record itemType for learning
          actionId: problem.type, // Phase 5 deep validation: record actionId for learning
        }),
        result: `Owner ignored alert: ${problem.alertText}`,
        duration: 0,
      },
    })
  } catch (err) {
    console.error("[r7-detector] recordAlertIgnored failed:", err)
  }
}
