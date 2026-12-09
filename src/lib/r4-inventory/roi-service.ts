// src/lib/r4-inventory/roi-service.ts
//
// R4 Inventory Manager — Phase 5: ROI Service.
//
// Computes the monthly inventory ROI for R4 — stock-outs avoided, expiry
// prevented, overstock cleared, AI cost, net ROI. Uses R4InventoryPerformance
// rows as the source of truth. Mirrors R5's roi-service pattern.

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface R4InventoryROI {
  month: string
  stockoutsAvoided: number
  stockoutAvoidedValue: number
  expiryPrevented: number
  expiryPreventedValue: number
  overstockCleared: number
  overstockClearedValue: number
  totalProposals: number
  approvedProposals: number
  rejectedProposals: number
  approvalRate: number
  aiCost: number
  netROI: number
  roiPercentage: number
  manualEffortSavedHours: number
  manualEffortSavedRupees: number
  dataAvailable: boolean
}

// ─── getR4MonthlyROI ──────────────────────────────────────────────────────────

export async function getR4MonthlyROI(
  tenantId: string,
  month?: string,
): Promise<R4InventoryROI> {
  const now = new Date()
  const monthStr = month || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
  const [year, monthNum] = monthStr.split("-").map(Number)
  const startOfMonth = new Date(year, monthNum - 1, 1, 0, 0, 0, 0)
  const endOfMonth = new Date(year, monthNum, 1, 0, 0, 0, 0)

  // 1. Load R4InventoryPerformance rows for the month
  const perfRows = await db.r4InventoryPerformance.findMany({
    where: { tenantId, createdAt: { gte: startOfMonth, lt: endOfMonth } },
    select: {
      id: true, proposalId: true, stockoutAvoidedValue: true,
      expiryPreventedValue: true, overstockClearedValue: true,
      receivedAt: true, stockAfter: true,
    },
  }).catch(() => [])

  // 2. Load AiActionLog rows for R4 this month
  const logs = await db.aiActionLog.findMany({
    where: {
      tenantId, roleId: "R4",
      actionType: { in: ["proposal_approved", "proposal_rejected"] },
      createdAt: { gte: startOfMonth, lt: endOfMonth },
    },
    select: { actionType: true, reasoningTrace: true },
  }).catch(() => [])

  const approvedProposals = logs.filter((l) => l.actionType === "proposal_approved").length
  const rejectedProposals = logs.filter((l) => l.actionType === "proposal_rejected").length
  const totalProposals = approvedProposals + rejectedProposals
  const approvalRate = totalProposals > 0 ? approvedProposals / totalProposals : 0

  // 3. Aggregate stockouts avoided (from perf rows with stockoutAvoidedValue)
  const stockoutsAvoided = perfRows.filter((r) => r.stockoutAvoidedValue !== null && r.stockoutAvoidedValue > 0 && r.receivedAt !== null).length
  const stockoutAvoidedValue = perfRows.reduce((s, r) => s + (r.stockoutAvoidedValue || 0), 0)

  // 4. Aggregate expiry prevented
  const expiryPrevented = perfRows.filter((r) => r.expiryPreventedValue !== null && r.expiryPreventedValue > 0).length
  const expiryPreventedValue = perfRows.reduce((s, r) => s + (r.expiryPreventedValue || 0), 0)

  // 5. Aggregate overstock cleared
  const overstockCleared = perfRows.filter((r) => r.overstockClearedValue !== null && r.overstockClearedValue > 0).length
  const overstockClearedValue = perfRows.reduce((s, r) => s + (r.overstockClearedValue || 0), 0)

  // 6. Compute AI cost
  const aiCost = totalProposals * 0.50 // ₹0.50 per LLM call for proposal title/description

  // 7. Compute net ROI
  const netROI = stockoutAvoidedValue + expiryPreventedValue + overstockClearedValue - aiCost
  const roiPercentage = aiCost > 0 ? (netROI / aiCost) * 100 : 0

  // 8. Manual effort saved (fixed estimates)
  const manualEffortSavedHours = 13 // 3 hours/week × 4.33 weeks/month
  const manualEffortSavedRupees = 1300 // 13 × ₹100/hour

  // 9. Data available flag
  const dataAvailable = totalProposals > 0 || stockoutsAvoided > 0 || expiryPrevented > 0 || overstockCleared > 0

  return {
    month: monthStr,
    stockoutsAvoided,
    stockoutAvoidedValue,
    expiryPrevented,
    expiryPreventedValue,
    overstockCleared,
    overstockClearedValue,
    totalProposals,
    approvedProposals,
    rejectedProposals,
    approvalRate,
    aiCost,
    netROI,
    roiPercentage,
    manualEffortSavedHours,
    manualEffortSavedRupees,
    dataAvailable,
  }
}

// ─── getR4ROITrend ────────────────────────────────────────────────────────────

export async function getR4ROITrend(
  tenantId: string,
  months: number = 6,
): Promise<R4InventoryROI[]> {
  const now = new Date()
  const trend: R4InventoryROI[] = []
  for (let i = months - 1; i >= 0; i--) {
    const monthDate = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const monthStr = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, "0")}`
    const roi = await getR4MonthlyROI(tenantId, monthStr)
    trend.push(roi)
  }
  return trend
}

// ─── formatR4ROISummary ───────────────────────────────────────────────────────

export function formatR4ROISummary(roi: R4InventoryROI): string {
  if (!roi.dataAvailable) {
    return `Not yet available — needs more data.`
  }
  return `R4 saved you ₹${Math.round(roi.netROI).toLocaleString("en-IN")} this month (${roi.stockoutsAvoided} stock-outs avoided, ₹${Math.round(roi.expiryPreventedValue).toLocaleString("en-IN")} expiry prevented, ₹${Math.round(roi.overstockClearedValue).toLocaleString("en-IN")} overstock cleared, ₹${Math.round(roi.aiCost).toLocaleString("en-IN")} AI cost).`
}
