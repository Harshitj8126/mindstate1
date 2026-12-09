import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    const tenant = await db.tenant.findUnique({ where: { id: ctx.tenantId }, select: { businessType: true } })
    const businessType = tenant?.businessType || "retail"
    const { getStockLevels, getExpiringItems, getSlowMovingItems, getOverstockItems } = await import("@/lib/r4-inventory/vertical-dispatchers")
    const [stockLevels, expiringItems, slowMovingItems, overstockItems] = await Promise.all([
      getStockLevels(ctx.tenantId, businessType),
      getExpiringItems(ctx.tenantId, businessType, 30),
      getSlowMovingItems(ctx.tenantId, businessType, 60),
      getOverstockItems(ctx.tenantId, businessType),
    ])
    const lowStockItems = stockLevels.filter((s) => s.isLow)
    const pendingProposals = await db.aiActionProposal.count({ where: { tenantId: ctx.tenantId, roleId: "R4", status: "pending" } })
    // ROI for savings
    const { getR4MonthlyROI } = await import("@/lib/r4-inventory/roi-service")
    const roi = await getR4MonthlyROI(ctx.tenantId)
    const savings = roi.netROI
    return NextResponse.json({
      lowStockCount: lowStockItems.length,
      lowStockValue: lowStockItems.reduce((s, i) => s + (i.unitCost || 0) * (i.reorderLevel * 2), 0),
      expiringCount: expiringItems.length,
      expiringValue: expiringItems.reduce((s, i) => s + (i.unitCost || 0) * i.quantity, 0),
      pendingPOs: pendingProposals,
      overstockCount: overstockItems.length,
      overstockValue: overstockItems.reduce((s, i) => s + i.totalValue, 0),
      slowMovingCount: slowMovingItems.length,
      slowMovingValue: slowMovingItems.reduce((s, i) => s + (i.unitCost || 0) * i.quantity, 0),
      savings,
      dataAvailable: roi.dataAvailable,
    })
  } catch (err: any) { return NextResponse.json({ error: String(err?.message||err).slice(0,200) }, { status: 500 }) }
}
