import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// ─── GET /api/v1/medical/dashboard ───────────────────────────────────────────
// Summary: total drugs, low stock count, pending prescriptions, upcoming refills,
//          expiring drugs (next 30 days), by category, by schedule, by status.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "medical_store") {
    return errorResponse("Pharmacy module is only available for medical store businesses", 403)
  }

  const now = new Date()
  const next30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
  const next7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)

  const [
    totalDrugs,
    drugsByCategory,
    drugsBySchedule,
    lowStockCount,
    expiringDrugs,
    expiredDrugs,
    pendingPrescriptions,
    prescriptionsByStatus,
    upcomingRefillsCount,
    upcomingRefillsList,
    expiringDrugsList,
    recentDrugs,
  ] = await Promise.all([
    db.medDrug.count({ where: { tenantId: ctx.tenant.id } }),
    db.medDrug.groupBy({ by: ["category"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.medDrug.groupBy({ by: ["schedule"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.medDrug.count({
      where: {
        tenantId: ctx.tenant.id,
        stockQuantity: { lte: db.medDrug.fields.reorderLevel },
      },
    }),
    db.medDrug.count({
      where: {
        tenantId: ctx.tenant.id,
        expiryDate: { gte: now, lte: next30Days },
      },
    }),
    db.medDrug.count({
      where: {
        tenantId: ctx.tenant.id,
        expiryDate: { lt: now },
      },
    }),
    db.medPrescription.count({
      where: { tenantId: ctx.tenant.id, status: "pending" },
    }),
    db.medPrescription.groupBy({
      by: ["status"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
    db.medRefill.count({
      where: {
        tenantId: ctx.tenant.id,
        refillDate: { gte: now, lte: next7Days },
        status: { in: ["pending", "sent"] },
      },
    }),
    db.medRefill.findMany({
      where: {
        tenantId: ctx.tenant.id,
        refillDate: { gte: now },
        status: { in: ["pending", "sent"] },
      },
      orderBy: { refillDate: "asc" },
      take: 10,
    }),
    db.medDrug.findMany({
      where: {
        tenantId: ctx.tenant.id,
        expiryDate: { gte: now, lte: next30Days },
      },
      orderBy: { expiryDate: "asc" },
      take: 10,
      select: {
        id: true, name: true, genericName: true, category: true,
        expiryDate: true, stockQuantity: true, batchNumber: true,
      },
    }),
    db.medDrug.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: {
        id: true, name: true, genericName: true, category: true,
        price: true, stockQuantity: true, schedule: true,
      },
    }),
  ])

  // Total inventory value (sum of price × stockQuantity)
  const allDrugsForValue = await db.medDrug.findMany({
    where: { tenantId: ctx.tenant.id },
    select: { price: true, stockQuantity: true },
  })
  const inventoryValue = allDrugsForValue.reduce(
    (sum, d) => sum + d.price * d.stockQuantity,
    0
  )

  return json({
    summary: {
      totalDrugs,
      lowStockCount,
      expiringDrugs,
      expiredDrugs,
      pendingPrescriptions,
      upcomingRefills: upcomingRefillsCount,
      inventoryValue,
    },
    drugsByCategory: drugsByCategory.reduce((acc, c) => ({ ...acc, [c.category]: c._count }), {}),
    drugsBySchedule: drugsBySchedule.reduce((acc, s) => ({ ...acc, [s.schedule]: s._count }), {}),
    prescriptionsByStatus: prescriptionsByStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    upcomingRefills: upcomingRefillsList,
    expiringDrugs: expiringDrugsList,
    recentDrugs,
  })
}
