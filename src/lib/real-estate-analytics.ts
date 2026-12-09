// ─────────────────────────────────────────────────────────────────────────────
// real-estate-analytics.ts — RE CRM analytics service layer
// ─────────────────────────────────────────────────────────────────────────────
// Composed queries powering the real-estate dashboards & reports:
//
//   1. getFunnelReport(tenantId)            — pipeline funnel + conversion rate
//   2. getSourceROI(tenantId)              — per-source leads/won/lost/value
//   3. getAgentPerformance(tenantId)        — per-agent leads/bookings/value
//   4. getCollectionAgeing(tenantId)         — overdue payment schedule buckets
//   5. getBrokerCommissionReport(tenantId) — per-broker accrual + payout status
//   6. getSalesVelocity(tenantId, months)   — bookings/wk + avg days to close
//   7. getInventoryAgeing(tenantId)        — per-project unit status + ageing
//   8. getDashboardSummary(tenantId)        — top-of-dashboard KPI cards
//
// All amounts in INR (Float). All functions are read-only (no mutations).
//
// Used by:
//   - GET /api/v1/crm/reports/funnel
//   - GET /api/v1/crm/reports/source-roi
//   - GET /api/v1/crm/reports/agent-performance
//   - GET /api/v1/crm/reports/collection-ageing
//   - GET /api/v1/crm/reports/broker-commissions
//   - GET /api/v1/crm/reports/sales-velocity
//   - GET /api/v1/crm/reports/inventory-ageing
//   - GET /api/v1/crm/reports/summary
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { PIPELINE_STAGES } from "@/lib/real-estate-crm"

// ─── Helpers ────────────────────────────────────────────────────────────────
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/** Normalise a lead status between underscore/hyphen variants. */
function normalizeStatus(status: string | null | undefined): string {
  if (!status) return "new"
  // closed_won ↔ closed-won, site_visit ↔ site-visit
  return status.replace(/-/g, "_")
}

/** Days between two dates (rounded, can be negative). */
function daysBetween(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / (24 * 60 * 60 * 1000))
}

// ─── 1. getFunnelReport ─────────────────────────────────────────────────────
export interface FunnelReport {
  stages: Record<string, number>
  conversionRate: number
  totalLeads: number
  closedWon: number
  closedLost: number
  avgTimeToClose?: number // days (only if there are converted leads)
}

export async function getFunnelReport(tenantId: string): Promise<FunnelReport> {
  // Single fetch — only the columns we need
  const leads = await db.crmLead.findMany({
    where: { tenantId },
    select: { status: true, createdAt: true, convertedAt: true },
  })

  // Build the funnel — initialise all stages to 0
  const stages: Record<string, number> = {}
  for (const stage of PIPELINE_STAGES) stages[stage.id] = 0

  let closedWonCount = 0
  let closedLostCount = 0
  let totalDaysToClose = 0
  let convertedWithTimestamp = 0

  for (const lead of leads) {
    const stage = normalizeStatus(lead.status)
    if (stages[stage] !== undefined) {
      stages[stage] += 1
    } else {
      // Unknown status — bucket under "new" so it doesn't disappear
      stages["new"] += 1
    }
    if (stage === "closed_won") {
      closedWonCount += 1
      if (lead.convertedAt) {
        totalDaysToClose += Math.max(0, daysBetween(lead.createdAt, lead.convertedAt))
        convertedWithTimestamp += 1
      }
    } else if (stage === "closed_lost") {
      closedLostCount += 1
    }
  }

  const totalLeads = leads.length
  const conversionRate = totalLeads > 0 ? round2((closedWonCount / totalLeads) * 100) : 0
  const avgTimeToClose = convertedWithTimestamp > 0
    ? round2(totalDaysToClose / convertedWithTimestamp)
    : undefined

  return {
    stages,
    conversionRate,
    totalLeads,
    closedWon: closedWonCount,
    closedLost: closedLostCount,
    avgTimeToClose,
  }
}

// ─── 2. getSourceROI ────────────────────────────────────────────────────────
export interface SourceROIEntry {
  source: string
  leads: number
  won: number
  lost: number
  conversionRate: number
  estimatedValue: number // INR — sum of agreementValue of won leads' bookings
}

export async function getSourceROI(tenantId: string): Promise<SourceROIEntry[]> {
  // Fetch leads with their related bookings (for value sum)
  // CrmBooking has leadId FK; we can pull bookings for each won lead.
  const leads = await db.crmLead.findMany({
    where: { tenantId },
    select: {
      id: true,
      source: true,
      status: true,
    },
  })

  // Collect all won lead IDs so we can fetch their bookings in a single query
  const wonLeadIds = leads
    .filter((l) => normalizeStatus(l.status) === "closed_won")
    .map((l) => l.id)

  // bookings: only bookings attached to won leads
  const bookings = wonLeadIds.length > 0
    ? await db.crmBooking.findMany({
        where: { tenantId, leadId: { in: wonLeadIds } },
        select: { leadId: true, agreementValue: true, status: true },
      })
    : []

  // Build a map leadId → total agreement value
  const valueByLead = new Map<string, number>()
  for (const b of bookings) {
    if (b.status === "cancelled") continue
    const prev = valueByLead.get(b.leadId!) ?? 0
    valueByLead.set(b.leadId!, prev + b.agreementValue)
  }

  // Aggregate by source
  const bySource = new Map<string, { leads: number; won: number; lost: number; value: number }>()
  for (const lead of leads) {
    const src = lead.source || "unknown"
    const entry = bySource.get(src) ?? { leads: 0, won: 0, lost: 0, value: 0 }
    entry.leads += 1
    const stage = normalizeStatus(lead.status)
    if (stage === "closed_won") {
      entry.won += 1
      entry.value += valueByLead.get(lead.id) ?? 0
    } else if (stage === "closed_lost") {
      entry.lost += 1
    }
    bySource.set(src, entry)
  }

  // Sort by leads desc, then value desc
  const result: SourceROIEntry[] = Array.from(bySource.entries())
    .map(([source, e]) => ({
      source,
      leads: e.leads,
      won: e.won,
      lost: e.lost,
      conversionRate: e.leads > 0 ? round2((e.won / e.leads) * 100) : 0,
      estimatedValue: round2(e.value),
    }))
    .sort((a, b) => b.leads - a.leads || b.estimatedValue - a.estimatedValue)

  return result
}

// ─── 3. getAgentPerformance ─────────────────────────────────────────────────
export interface AgentPerformanceEntry {
  agentId: string
  agentName: string | null
  leadsAssigned: number
  leadsWon: number
  conversionRate: number
  totalBookingValue: number
  avgResponseTimeHours?: number
}

export async function getAgentPerformance(tenantId: string): Promise<AgentPerformanceEntry[]> {
  // CrmLead.assignedAgent is a free-text field (often a userId, sometimes a name)
  const leads = await db.crmLead.findMany({
    where: { tenantId },
    select: { id: true, assignedAgent: true, status: true, createdAt: true, lastContactedAt: true },
  })

  // Filter to leads that have an agent assigned
  const assignedLeads = leads.filter((l) => l.assignedAgent && l.assignedAgent.trim().length > 0)
  const wonLeadIds = assignedLeads
    .filter((l) => normalizeStatus(l.status) === "closed_won")
    .map((l) => l.id)

  // Fetch booking value for won leads
  const bookings = wonLeadIds.length > 0
    ? await db.crmBooking.findMany({
        where: { tenantId, leadId: { in: wonLeadIds } },
        select: { leadId: true, agreementValue: true, status: true },
      })
    : []
  const valueByLead = new Map<string, number>()
  for (const b of bookings) {
    if (b.status === "cancelled") continue
    const prev = valueByLead.get(b.leadId!) ?? 0
    valueByLead.set(b.leadId!, prev + b.agreementValue)
  }

  // Aggregate by agent
  const byAgent = new Map<string, {
    leadsAssigned: number
    leadsWon: number
    totalBookingValue: number
    totalResponseHours: number
    responseSamples: number
  }>()

  for (const lead of assignedLeads) {
    const agentId = lead.assignedAgent!
    const entry = byAgent.get(agentId) ?? {
      leadsAssigned: 0,
      leadsWon: 0,
      totalBookingValue: 0,
      totalResponseHours: 0,
      responseSamples: 0,
    }
    entry.leadsAssigned += 1
    const stage = normalizeStatus(lead.status)
    if (stage === "closed_won") {
      entry.leadsWon += 1
      entry.totalBookingValue += valueByLead.get(lead.id) ?? 0
    }
    // Avg response time = lastContactedAt - createdAt (in hours)
    if (lead.lastContactedAt) {
      const diffMs = lead.lastContactedAt.getTime() - lead.createdAt.getTime()
      if (diffMs >= 0) {
        entry.totalResponseHours += diffMs / (60 * 60 * 1000)
        entry.responseSamples += 1
      }
    }
    byAgent.set(agentId, entry)
  }

  // Look up agent names — try matching by userId first, fall back to using the raw value
  const agentIds = Array.from(byAgent.keys())
  const users = agentIds.length > 0
    ? await db.user.findMany({
        where: { id: { in: agentIds } },
        select: { id: true, name: true, email: true },
      })
    : []
  const userMap = new Map(users.map((u) => [u.id, u]))

  const result: AgentPerformanceEntry[] = Array.from(byAgent.entries())
    .map(([agentId, e]) => {
      const user = userMap.get(agentId)
      return {
        agentId,
        agentName: user?.name ?? user?.email ?? agentId,
        leadsAssigned: e.leadsAssigned,
        leadsWon: e.leadsWon,
        conversionRate: e.leadsAssigned > 0 ? round2((e.leadsWon / e.leadsAssigned) * 100) : 0,
        totalBookingValue: round2(e.totalBookingValue),
        avgResponseTimeHours: e.responseSamples > 0
          ? round2(e.totalResponseHours / e.responseSamples)
          : undefined,
      }
    })
    .sort((a, b) => b.totalBookingValue - a.totalBookingValue || b.leadsAssigned - a.leadsAssigned)

  return result
}

// ─── 4. getCollectionAgeing ──────────────────────────────────────────────────
export interface CollectionAgeing {
  buckets: {
    current: number
    "1-7": number
    "8-30": number
    "31-60": number
    "60+": number
  }
  totalOverdue: number
  overdueBookings: Array<{
    bookingId: string
    customerName: string
    overdueAmount: number
    daysOverdue: number
  }>
}

export async function getCollectionAgeing(tenantId: string): Promise<CollectionAgeing> {
  // An item is overdue if status="overdue" OR (status="demand_raised" AND dueDate < now)
  const now = new Date()
  const items = await db.crmPaymentScheduleItem.findMany({
    where: {
      paymentPlan: { tenantId },
      OR: [
        { status: "overdue" },
        { status: "demand_raised", dueDate: { lt: now } },
        { status: "pending", dueDate: { lt: now } },
      ],
    },
    select: {
      id: true,
      paymentPlanId: true,
      amount: true,
      gstAmount: true,
      totalAmount: true,
      paidAmount: true,
      dueDate: true,
      status: true,
      paymentPlan: {
        select: {
          bookingId: true,
          booking: {
            select: { id: true, customerName: true, bookingNumber: true },
          },
        },
      },
    },
  })

  const buckets = { current: 0, "1-7": 0, "8-30": 0, "31-60": 0, "60+": 0 }
  let totalOverdue = 0
  const overdueByBooking = new Map<string, { customerName: string; amount: number; maxDaysOverdue: number }>()

  for (const item of items) {
    // Overdue amount = totalAmount - paidAmount (only positive)
    const overdue = round2(Math.max(0, item.totalAmount - item.paidAmount))
    if (overdue <= 0) continue

    const due = item.dueDate ?? now
    const days = Math.max(0, daysBetween(due, now))
    totalOverdue += overdue

    if (days === 0) buckets.current += overdue
    else if (days <= 7) buckets["1-7"] += overdue
    else if (days <= 30) buckets["8-30"] += overdue
    else if (days <= 60) buckets["31-60"] += overdue
    else buckets["60+"] += overdue

    // Aggregate to booking level
    const booking = item.paymentPlan.booking
    if (booking) {
      const entry = overdueByBooking.get(booking.id) ?? {
        customerName: booking.customerName,
        amount: 0,
        maxDaysOverdue: 0,
      }
      entry.amount = round2(entry.amount + overdue)
      entry.maxDaysOverdue = Math.max(entry.maxDaysOverdue, days)
      overdueByBooking.set(booking.id, entry)
    }
  }

  // Round buckets to 2 decimals
  ;(Object.keys(buckets) as Array<keyof CollectionAgeing["buckets"]>).forEach((k) => {
    buckets[k] = round2(buckets[k])
  })

  const overdueBookings = Array.from(overdueByBooking.entries())
    .map(([bookingId, e]) => ({
      bookingId,
      customerName: e.customerName,
      overdueAmount: e.amount,
      daysOverdue: e.maxDaysOverdue,
    }))
    .sort((a, b) => b.overdueAmount - a.overdueAmount)
    .slice(0, 100) // cap to 100 rows for the API response

  return {
    buckets,
    totalOverdue: round2(totalOverdue),
    overdueBookings,
  }
}

// ─── 5. getBrokerCommissionReport ───────────────────────────────────────────
export interface BrokerCommissionEntry {
  brokerId: string
  brokerName: string
  dealsCount: number
  totalCommission: number
  totalTds: number
  totalNetPayable: number
  accruedCount: number
  approvedCount: number
  paidCount: number
  pendingPayout: number // approved-but-not-paid net payable
}

export async function getBrokerCommissionReport(tenantId: string): Promise<BrokerCommissionEntry[]> {
  const accruals = await db.crmCommissionAccrual.findMany({
    where: { tenantId },
    select: {
      id: true,
      brokerId: true,
      dealValue: true,
      commissionAmount: true,
      tdsAmount: true,
      netPayable: true,
      status: true,
    },
  })

  const brokerIds = Array.from(new Set(accruals.map((a) => a.brokerId)))
  const brokers = brokerIds.length > 0
    ? await db.crmBroker.findMany({
        where: { id: { in: brokerIds } },
        select: { id: true, name: true, firmName: true },
      })
    : []
  const brokerMap = new Map(brokers.map((b) => [b.id, b]))

  const byBroker = new Map<string, {
    brokerId: string
    dealsCount: number
    totalCommission: number
    totalTds: number
    totalNetPayable: number
    accruedCount: number
    approvedCount: number
    paidCount: number
    pendingPayout: number
  }>()

  for (const a of accruals) {
    if (a.status === "cancelled") continue
    const entry = byBroker.get(a.brokerId) ?? {
      brokerId: a.brokerId,
      dealsCount: 0,
      totalCommission: 0,
      totalTds: 0,
      totalNetPayable: 0,
      accruedCount: 0,
      approvedCount: 0,
      paidCount: 0,
      pendingPayout: 0,
    }
    entry.dealsCount += 1
    entry.totalCommission += a.commissionAmount
    entry.totalTds += a.tdsAmount
    entry.totalNetPayable += a.netPayable
    if (a.status === "accrued") entry.accruedCount += 1
    else if (a.status === "approved") {
      entry.approvedCount += 1
      entry.pendingPayout += a.netPayable
    } else if (a.status === "paid") {
      entry.paidCount += 1
    }
    byBroker.set(a.brokerId, entry)
  }

  const result: BrokerCommissionEntry[] = Array.from(byBroker.values())
    .map((e) => {
      const broker = brokerMap.get(e.brokerId)
      return {
        brokerId: e.brokerId,
        brokerName: broker ? (broker.firmName ? `${broker.firmName} (${broker.name})` : broker.name) : e.brokerId,
        dealsCount: e.dealsCount,
        totalCommission: round2(e.totalCommission),
        totalTds: round2(e.totalTds),
        totalNetPayable: round2(e.totalNetPayable),
        accruedCount: e.accruedCount,
        approvedCount: e.approvedCount,
        paidCount: e.paidCount,
        pendingPayout: round2(e.pendingPayout),
      }
    })
    .sort((a, b) => b.totalNetPayable - a.totalNetPayable)

  return result
}

// ─── 6. getSalesVelocity ─────────────────────────────────────────────────────
export interface SalesVelocity {
  bookingsPerWeek: number
  avgDaysToClose: number
  totalValue: number
  byProject: Array<{
    projectId: string
    projectName: string
    bookingsCount: number
    totalValue: number
  }>
}

export async function getSalesVelocity(tenantId: string, periodMonths: number = 3): Promise<SalesVelocity> {
  // Date range: [now - periodMonths, now]
  const now = new Date()
  const periodStart = new Date(now)
  periodStart.setMonth(periodStart.getMonth() - periodMonths)

  const bookings = await db.crmBooking.findMany({
    where: {
      tenantId,
      createdAt: { gte: periodStart, lte: now },
      status: { not: "cancelled" },
    },
    select: {
      id: true,
      bookingNumber: true,
      agreementValue: true,
      createdAt: true,
      agreementDate: true,
      registrationDate: true,
      status: true,
      projectId: true,
    },
  })

  // Bookings per week — periodMonths → weeks = periodMonths * 52 / 12
  const weeksInPeriod = (periodMonths * 52) / 12
  const bookingsPerWeek = weeksInPeriod > 0 ? round2(bookings.length / weeksInPeriod) : 0

  // Avg days to close — measured from createdAt to agreementDate OR registrationDate
  // (whichever is present and the booking has reached "registered" status)
  let totalDaysToClose = 0
  let closeSamples = 0
  for (const b of bookings) {
    // Use the most-recent of agreementDate or registrationDate
    const closeDate = b.registrationDate ?? b.agreementDate ?? null
    if (closeDate) {
      const diff = daysBetween(b.createdAt, closeDate)
      if (diff >= 0) {
        totalDaysToClose += diff
        closeSamples += 1
      }
    }
  }
  const avgDaysToClose = closeSamples > 0 ? round2(totalDaysToClose / closeSamples) : 0

  // Total value
  const totalValue = round2(bookings.reduce((sum, b) => sum + b.agreementValue, 0))

  // Breakdown by project
  const byProjectMap = new Map<string, { projectId: string; projectName: string; bookingsCount: number; totalValue: number }>()
  const projectIds = Array.from(new Set(bookings.map((b) => b.projectId).filter((p): p is string => !!p)))
  const projects = projectIds.length > 0
    ? await db.crmProject.findMany({
        where: { id: { in: projectIds } },
        select: { id: true, name: true },
      })
    : []
  const projectNameMap = new Map(projects.map((p) => [p.id, p.name]))

  for (const b of bookings) {
    if (!b.projectId) continue
    const name = projectNameMap.get(b.projectId) ?? "Unknown Project"
    const entry = byProjectMap.get(b.projectId) ?? {
      projectId: b.projectId,
      projectName: name,
      bookingsCount: 0,
      totalValue: 0,
    }
    entry.bookingsCount += 1
    entry.totalValue = round2(entry.totalValue + b.agreementValue)
    byProjectMap.set(b.projectId, entry)
  }

  const byProject = Array.from(byProjectMap.values())
    .sort((a, b) => b.totalValue - a.totalValue || b.bookingsCount - a.bookingsCount)

  return { bookingsPerWeek, avgDaysToClose, totalValue, byProject }
}

// ─── 7. getInventoryAgeing ───────────────────────────────────────────────────
export interface InventoryAgeingProject {
  projectId: string
  projectName: string
  total: number
  available: number
  hold: number
  booked: number
  sold: number
  blocked: number
  unsold90d: number
  unsold180d: number
}

export interface InventoryAgeing {
  byProject: InventoryAgeingProject[]
}

export async function getInventoryAgeing(tenantId: string): Promise<InventoryAgeing> {
  // Fetch all units + their projects
  const units = await db.crmProjectUnit.findMany({
    where: { tenantId },
    select: {
      id: true,
      projectId: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      project: { select: { id: true, name: true } },
    },
  })

  const now = new Date()
  const ninetyDaysAgo = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000)
  const oneHundredEightyDaysAgo = new Date(now.getTime() - 180 * 24 * 60 * 60 * 1000)

  const byProject = new Map<string, InventoryAgeingProject>()

  for (const u of units) {
    const projectId = u.projectId
    const projectName = u.project?.name ?? "Unknown Project"
    const entry: InventoryAgeingProject = byProject.get(projectId) ?? {
      projectId,
      projectName,
      total: 0,
      available: 0,
      hold: 0,
      booked: 0,
      sold: 0,
      blocked: 0,
      unsold90d: 0,
      unsold180d: 0,
    }

    entry.total += 1

    // Status counters
    switch (u.status) {
      case "available": entry.available += 1; break
      case "hold": entry.hold += 1; break
      case "booked": entry.booked += 1; break
      case "sold": entry.sold += 1; break
      case "blocked": entry.blocked += 1; break
      default:
        // Unknown status — bucket under available
        entry.available += 1; break
    }

    // Unsold ageing — units that are still available/hold/blocked and have
    // been on the market for > 90 / 180 days. We measure from `updatedAt`
    // (last status change), or `createdAt` (first listed) — whichever is
    // more conservative (older).
    const isUnsold = u.status === "available" || u.status === "hold" || u.status === "blocked"
    if (isUnsold) {
      // Use createdAt for the original listing date (more conservative)
      const listedDate = u.createdAt
      if (listedDate < oneHundredEightyDaysAgo) {
        entry.unsold180d += 1
        entry.unsold90d += 1 // 180d implies 90d
      } else if (listedDate < ninetyDaysAgo) {
        entry.unsold90d += 1
      }
    }

    byProject.set(projectId, entry)
  }

  // Sort by total units desc
  const result = Array.from(byProject.values())
    .sort((a, b) => b.total - a.total)

  return { byProject: result }
}

// ─── 8. getDashboardSummary ─────────────────────────────────────────────────
export interface DashboardSummary {
  leads: number
  hotLeads: number
  bookings: number
  activeProjects: number
  totalBookingValue: number
  totalCommissionAccrued: number
  collectionRate: number       // % — received / agreementValue across all bookings
  overdueAmount: number
  siteVisitsThisWeek: number
}

export async function getDashboardSummary(tenantId: string): Promise<DashboardSummary> {
  const now = new Date()
  const weekFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)

  const [
    totalLeads,
    hotLeads,
    totalBookings,
    activeProjects,
    bookingsData,
    commissionSum,
    overdueItems,
    siteVisitsThisWeek,
  ] = await Promise.all([
    // Total leads
    db.crmLead.count({ where: { tenantId } }),
    // Hot leads — priority high & not in closed-won/lost
    db.crmLead.count({
      where: {
        tenantId,
        priority: "high",
        status: { notIn: ["closed_won", "closed-won", "closed_lost", "closed-lost"] },
      },
    }),
    // Total bookings (not cancelled)
    db.crmBooking.count({
      where: { tenantId, status: { not: "cancelled" } },
    }),
    // Active projects
    db.crmProject.count({
      where: { tenantId, isActive: true },
    }),
    // Bookings financial summary
    db.crmBooking.findMany({
      where: { tenantId, status: { not: "cancelled" } },
      select: { agreementValue: true, totalReceived: true },
    }),
    // Total commission accrued
    db.crmCommissionAccrual.aggregate({
      where: { tenantId, status: { not: "cancelled" } },
      _sum: { commissionAmount: true },
    }),
    // Overdue payment items
    db.crmPaymentScheduleItem.findMany({
      where: {
        paymentPlan: { tenantId },
        OR: [
          { status: "overdue" },
          { status: "demand_raised", dueDate: { lt: now } },
          { status: "pending", dueDate: { lt: now } },
        ],
      },
      select: { totalAmount: true, paidAmount: true },
    }),
    // Site visits this week
    db.crmSiteVisit.count({
      where: {
        tenantId,
        scheduledAt: { gte: now, lte: weekFromNow },
        status: "scheduled",
      },
    }),
  ])

  // Compute totals
  const totalBookingValue = bookingsData.reduce((s, b) => s + b.agreementValue, 0)
  const totalReceived = bookingsData.reduce((s, b) => s + b.totalReceived, 0)
  const collectionRate = totalBookingValue > 0
    ? round2((totalReceived / totalBookingValue) * 100)
    : 0
  const overdueAmount = overdueItems.reduce(
    (s, i) => s + Math.max(0, i.totalAmount - i.paidAmount),
    0,
  )

  return {
    leads: totalLeads,
    hotLeads,
    bookings: totalBookings,
    activeProjects,
    totalBookingValue: round2(totalBookingValue),
    totalCommissionAccrued: round2(commissionSum._sum.commissionAmount ?? 0),
    collectionRate,
    overdueAmount: round2(overdueAmount),
    siteVisitsThisWeek,
  }
}
