// ─────────────────────────────────────────────────────────────────────────────
// ai-employee-shared-context.ts — Shared Business Brain for AI Employees.
// ─────────────────────────────────────────────────────────────────────────────
// Implements vision A.4: all six agents read from one common context layer.
// This is a lightweight structured-facts store that provides real-time
// business state to all agents — a fact the Accountant records (a failed
// payment) is instantly visible to the Receptionist without a human relaying it.
//
// The shared context has two layers:
//   1. Structured facts store (this file) — recent bookings, payments,
//      complaints, stock levels, sentiment scores. Updated in real-time.
//   2. Vector store (existing Qdrant/vector-store.ts) — documents, catalog,
//      policies. Already shared across the chatbot.
//
// Usage:
//   import { sharedContext } from "@/lib/ai-employee-shared-context"
//   const stock = await sharedContext.getStockLevels(tenantId)
//   const sentiment = await sharedContext.getSentimentTrend(tenantId, customerId)
//   sharedContext.recordFact(tenantId, "payment.failed", { invoiceId, amount })
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface StockFact {
  productId: string
  productName: string
  quantity: number
  lowStockThreshold: number
  isLow: boolean
  isCritical: boolean
  expiryDate: Date | null
}

export interface BookingFact {
  appointmentId: string
  customerName: string
  customerPhone: string
  serviceName: string
  stylistName: string | null
  scheduledAt: Date
  status: string
  noShowRiskScore: number | null
}

export interface SentimentFact {
  customerId: string
  customerName: string
  currentSentiment: "positive" | "neutral" | "negative"
  sentimentTrajectory: ("positive" | "neutral" | "negative")[]
  trendDirection: "improving" | "stable" | "declining"
  lastVisitAt: Date | null
  complaintCount: number
}

export interface CashFlowFact {
  confirmedRevenue30d: number
  confirmedRevenue60d: number
  confirmedRevenue90d: number
  expectedShortfall90d: number | null
  cashInBank: number
  pendingPayments: number
}

export interface DemandFact {
  date: string
  hour: number
  expectedBookings: number
  historicalAverage: number
  isSpike: boolean
  staffScheduled: number
  isUnderstaffed: boolean
}

// ─── Shared Context Implementation ──────────────────────────────────────────

class SharedBusinessContext {
  /**
   * Get current stock levels for a tenant — used by Operations Manager
   * and Sales Associate to check real-time inventory.
   */
  async getStockLevels(tenantId: string): Promise<StockFact[]> {
    const products = await db.inventoryItem.findMany({
      where: { tenantId, isActive: true },
      select: {
        id: true, name: true, quantityInStock: true, reservedStock: true,
        lowStockThreshold: true, expiryDate: true,
      },
    })
    return products.map(p => ({
      productId: p.id,
      productName: p.name,
      quantity: p.quantityInStock - p.reservedStock,
      lowStockThreshold: p.lowStockThreshold,
      isLow: (p.quantityInStock - p.reservedStock) <= p.lowStockThreshold,
      isCritical: (p.quantityInStock - p.reservedStock) <= (p.lowStockThreshold * 0.5),
      expiryDate: p.expiryDate,
    }))
  }

  /**
   * Get upcoming bookings for a tenant — used by Receptionist for
   * no-show scoring and by Sales Associate for upsell timing.
   * Phase F6: cross-vertical — uses the vertical dispatchers from F2.
   */
  async getUpcomingBookings(tenantId: string, daysAhead: number = 7): Promise<BookingFact[]> {
    // Get the tenant's business type
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { businessType: true },
    })
    if (!tenant) return []

    // Phase F6: use the cross-vertical dispatcher
    try {
      const { getUpcomingBookings: dispatchBookings } = await import("./ai-employee/vertical-dispatchers")
      const bookings = await dispatchBookings(tenantId, tenant.businessType)
      return bookings.map(b => ({
        appointmentId: b.id,
        customerName: b.customerName,
        customerPhone: b.customerPhone,
        serviceName: b.bookingType, // generic — the dispatcher returns bookingType
        stylistName: null,
        scheduledAt: b.scheduledAt,
        status: b.status,
        noShowRiskScore: null,
      }))
    } catch {
      return [] // fallback
    }
  }

  /**
   * Get sentiment trajectory for a customer — used by Customer Support
   * for declining-relationship detection (vision: "fine → fine → slightly
   * annoyed → annoyed").
   */
  async getSentimentTrend(tenantId: string, customerId?: string): Promise<SentimentFact[]> {
    // Phase F6: cross-vertical — use the dispatcher
    try {
      const { getCustomerFeedback } = await import("./ai-employee/vertical-dispatchers")
      const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { businessType: true } })
      if (!tenant) return []
      const feedbacks = await getCustomerFeedback(tenantId, tenant.businessType, 30)
      if (feedbacks.length === 0) return []

      // Group by customer (using customerName as the key since we don't have customerId in the dispatcher output)
      const byCustomer = new Map<string, SentimentFact>()
      for (const f of feedbacks) {
        const name = f.customerName || "Unknown"
        const sentiment = f.rating >= 4 ? "positive" : f.rating >= 3 ? "neutral" : "negative"
        let entry = byCustomer.get(name)
        if (!entry) {
          entry = {
            customerId: name,
            customerName: name,
            currentSentiment: sentiment,
            sentimentTrajectory: [],
            trendDirection: "stable",
            lastVisitAt: null,
            complaintCount: 0,
          }
          byCustomer.set(name, entry)
        }
        entry.sentimentTrajectory.push(sentiment)
        entry.lastVisitAt = f.createdAt
        if (sentiment === "negative") entry.complaintCount++
      }

      // Compute trend direction
      for (const entry of byCustomer.values()) {
        if (entry.sentimentTrajectory.length >= 2) {
          const last = entry.sentimentTrajectory[entry.sentimentTrajectory.length - 1]
          const prev = entry.sentimentTrajectory[entry.sentimentTrajectory.length - 2]
          if (last === "negative" && prev !== "negative") entry.trendDirection = "declining"
          else if (last === "positive" && prev !== "positive") entry.trendDirection = "improving"
        }
      }

      return Array.from(byCustomer.values())
    } catch {
      return [] // fallback
    }
  }

  /**
   * Get cash flow forecast — used by Accountant for shortfall prediction.
   */
  async getCashFlowForecast(tenantId: string): Promise<CashFlowFact> {
    const now = new Date()
    const d30 = new Date(); d30.setDate(d30.getDate() + 30)
    const d60 = new Date(); d60.setDate(d60.getDate() + 60)
    const d90 = new Date(); d90.setDate(d90.getDate() + 90)

    // Confirmed future revenue (from paid invoices + confirmed bookings)
    const [paid30, paid60, paid90] = await Promise.all([
      db.universalInvoice.aggregate({ where: { tenantId, issuedAt: { gte: now, lte: d30 }, paymentStatus: "paid" }, _sum: { grandTotal: true } }),
      db.universalInvoice.aggregate({ where: { tenantId, issuedAt: { gte: now, lte: d60 }, paymentStatus: "paid" }, _sum: { grandTotal: true } }),
      db.universalInvoice.aggregate({ where: { tenantId, issuedAt: { gte: now, lte: d90 }, paymentStatus: "paid" }, _sum: { grandTotal: true } }),
    ])

    // Pending payments
    const pending = await db.universalInvoice.aggregate({
      where: { tenantId, paymentStatus: { in: ["unpaid", "partial"] } },
      _sum: { balanceDue: true },
    })

    return {
      confirmedRevenue30d: paid30._sum.grandTotal || 0,
      confirmedRevenue60d: paid60._sum.grandTotal || 0,
      confirmedRevenue90d: paid90._sum.grandTotal || 0,
      expectedShortfall90d: null, // computed by predictive module
      cashInBank: 0, // not tracked yet
      pendingPayments: pending._sum.balanceDue || 0,
    }
  }

  /**
   * Get demand forecast — used by Operations Manager for staffing.
   */
  async getDemandForecast(tenantId: string, date: Date): Promise<DemandFact[]> {
    // Get historical booking counts by hour for the same weekday over last 4 weeks
    const dayOfWeek = date.getDay()
    const fourWeeksAgo = new Date()
    fourWeeksAgo.setDate(fourWeeksAgo.getDate() - 28)

    const appointments = await db.salonAppointment.findMany({
      where: {
        tenantId,
        scheduledAt: { gte: fourWeeksAgo, lte: date },
        status: { in: ["booked", "confirmed", "completed"] },
      },
      select: { scheduledAt: true },
    })

    // Group by hour
    const hourCounts = new Map<number, number[]>()
    for (const a of appointments) {
      const hour = a.scheduledAt.getHours()
      if (a.scheduledAt.getDay() === dayOfWeek) {
        if (!hourCounts.has(hour)) hourCounts.set(hour, [])
        hourCounts.get(hour)!.push(1)
      }
    }

    const facts: DemandFact[] = []
    for (let h = 9; h <= 21; h++) {
      const counts = hourCounts.get(h) || []
      const historicalAverage = counts.length > 0 ? counts.reduce((a, b) => a + b, 0) / counts.length : 0
      const expectedBookings = Math.round(historicalAverage)
      const isSpike = expectedBookings > (historicalAverage * 1.5)

      facts.push({
        date: date.toISOString().slice(0, 10),
        hour: h,
        expectedBookings,
        historicalAverage,
        isSpike,
        staffScheduled: 0, // not tracked yet
        isUnderstaffed: isSpike,
      })
    }

    return facts
  }

  /**
   * Record a fact in the shared context — called by any agent when something
   * noteworthy happens. This writes to AiActionLog with actionType "fact:recorded".
   */
  async recordFact(
    tenantId: string,
    factType: string,
    data: Record<string, any>,
    roleId?: string,
  ): Promise<void> {
    try {
      await db.aiActionLog.create({
        data: {
          tenantId,
          roleId: roleId || null,
          actionType: `fact:${factType}`,
          behaviorMode: "automated",
          authorityTier: "autonomous",
          reasoningTrace: JSON.stringify(data),
          result: `Fact recorded: ${factType}`,
          duration: 0,
        },
      })
    } catch (e) {
      console.error("[shared-context] recordFact failed:", e)
    }
  }

  /**
   * Get recent AI employee actions for a tenant — the "what did my AI
   * employees do today" view.
   */
  async getRecentActions(tenantId: string, limit: number = 50): Promise<any[]> {
    return db.aiActionLog.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      take: limit,
    })
  }

  /**
   * Get pending proposals for a tenant — actions that need owner approval.
   */
  async getPendingProposals(tenantId: string): Promise<any[]> {
    return db.aiActionProposal.findMany({
      where: { tenantId, status: "pending" },
      orderBy: { priority: "desc", createdAt: "desc" },
    })
  }
}

// ─── Singleton shared context ──────────────────────────────────────────────

export const sharedContext = new SharedBusinessContext()
