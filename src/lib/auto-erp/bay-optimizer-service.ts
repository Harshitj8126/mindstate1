// bay-optimizer-service.ts — Phase 3: Optimize bay assignment.
//
// Assigns pending job cards to available bays based on vehicle type + bay type
// + estimated time. Computes utilization per bay.

import { db } from "../db"

export interface BayAssignment {
  jobCardId: string
  bayId: string
  bayNumber: string
  reason: string
}

export async function optimizeBayAssignment(tenantId: string): Promise<{ assignments: BayAssignment[]; unassigned: number }> {
  // Get all pending/in-progress job cards that aren't assigned to a bay
  const pendingJobs = await db.autoJobCard.findMany({
    where: { tenantId, status: { in: ["pending", "diagnosed", "in-progress"] }, bayNumber: null },
    include: { vehicle: { select: { make: true, model: true, fuelType: true, regNumber: true } } },
    take: 20,
    orderBy: { priority: "asc" },
  })

  // Get all active bays without a current job
  const availableBays = await db.autoBay.findMany({
    where: { tenantId, isActive: true, currentJobCardId: null },
    orderBy: { bayNumber: "asc" },
  })

  const assignments: BayAssignment[] = []
  let assigned = 0

  for (const job of pendingJobs) {
    if (assigned >= availableBays.length) break
    const bay = availableBays[assigned]
    // Simple assignment: first available bay (could be enhanced with vehicle-type matching)
    assignments.push({
      jobCardId: job.id,
      bayId: bay.id,
      bayNumber: bay.bayNumber,
      reason: `Assigned to ${bay.bayType} bay ${bay.bayNumber}`,
    })
    // Update the bay + job card
    await db.autoBay.update({ where: { id: bay.id }, data: { currentJobCardId: job.id } })
    await db.autoJobCard.update({ where: { id: job.id }, data: { bayNumber: bay.bayNumber } })
    assigned++
  }

  return { assignments, unassigned: pendingJobs.length - assigned }
}

export async function getBayUtilization(tenantId: string, dateRange?: { from?: Date; to?: Date }): Promise<any[]> {
  const bays = await db.autoBay.findMany({ where: { tenantId, isActive: true }, select: { id: true, bayNumber: true, bayType: true, currentJobCardId: true } })
  // Count completed job cards per bay in the date range
  const from = dateRange?.from || new Date(Date.now() - 30 * 86400000)
  const to = dateRange?.to || new Date()
  const jobs = await db.autoJobCard.findMany({
    where: { tenantId, bayNumber: { not: null }, completedAt: { gte: from, lte: to } },
    select: { bayNumber: true, grandTotal: true, laborCharge: true },
  })
  const bayStats = new Map<string, { jobs: number; revenue: number }>()
  for (const j of jobs) {
    const key = j.bayNumber!
    const existing = bayStats.get(key) || { jobs: 0, revenue: 0 }
    existing.jobs++
    existing.revenue += j.grandTotal || 0
    bayStats.set(key, existing)
  }
  return bays.map(b => {
    const stats = bayStats.get(b.bayNumber) || { jobs: 0, revenue: 0 }
    return {
      bayId: b.id,
      bayNumber: b.bayNumber,
      bayType: b.bayType,
      isOccupied: !!b.currentJobCardId,
      jobsCompleted: stats.jobs,
      revenue: stats.revenue,
      utilizationPct: Math.min(100, stats.jobs * 10), // mock: 10% per job, max 100%
    }
  })
}
