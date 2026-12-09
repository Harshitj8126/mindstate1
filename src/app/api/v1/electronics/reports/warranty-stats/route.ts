import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/reports/warranty-stats ──────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  const now = new Date()
  try {
    const where: any = { tenantId: ctx.tenant.id, status: { in: ["sold", "exchanged"] } }
    if (dateFrom || dateTo) {
      where.saleDate = {}
      if (dateFrom) where.saleDate.gte = new Date(dateFrom)
      if (dateTo) where.saleDate.lte = new Date(dateTo)
    }
    const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
    const in7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
    const [
      totalSales, underWarranty, expiring30, expiring7, expired,
      extendedWarrantyCount, amcCount, cardsUploaded,
    ] = await Promise.all([
      db.elecSale.count({ where }),
      db.elecSale.count({ where: { ...where, warrantyEndDate: { gte: now } } }),
      db.elecSale.count({ where: { ...where, warrantyEndDate: { gte: now, lte: in30Days } } }),
      db.elecSale.count({ where: { ...where, warrantyEndDate: { gte: now, lte: in7Days } } }),
      db.elecSale.count({ where: { ...where, warrantyEndDate: { lt: now } } }),
      db.elecSale.count({ where: { ...where, extendedWarrantyPurchased: true } }),
      db.elecSale.count({ where: { ...where, amcContractId: { not: null } } }),
      db.elecWarrantyCard.count({ where: { tenantId: ctx.tenant.id } }),
    ])
    return json({
      totalSales,
      underWarranty,
      expiring30Days: expiring30,
      expiring7Days: expiring7,
      expired,
      extendedWarrantyCount,
      amcLinkedCount: amcCount,
      warrantyCardsUploaded: cardsUploaded,
    })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch warranty stats", 422)
  }
}
