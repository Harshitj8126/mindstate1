import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// ─── GET /api/v1/electronics/dashboard ───────────────────────────────────────
// Summary: total products, low stock, total sales, pending service requests,
// warranty expiring soon, revenue
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "electronics") {
    return errorResponse("Electronics module is only available for electronics businesses", 403)
  }

  const now = new Date()
  const next30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

  const [
    totalProducts,
    productsByCategory,
    productsByBrand,
    lowStockCount,
    totalSales,
    salesByStatus,
    warrantyExpiringCount,
    pendingServiceRequests,
    serviceRequestsByStatus,
    serviceRequestsByPriority,
    warrantyClaimCount,
    recentSales,
    pendingServiceRequestsList,
    lowStockProducts,
    warrantyExpiringSales,
  ] = await Promise.all([
    db.elecProduct.count({ where: { tenantId: ctx.tenant.id } }),
    db.elecProduct.groupBy({ by: ["category"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.elecProduct.groupBy({ by: ["brand"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.elecProduct.count({
      where: {
        tenantId: ctx.tenant.id,
        stockQuantity: { lte: db.elecProduct.fields.reorderLevel },
      },
    }),
    db.elecSale.count({ where: { tenantId: ctx.tenant.id, status: { in: ["sold", "exchanged"] } } }),
    db.elecSale.groupBy({ by: ["status"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.elecSale.count({
      where: {
        tenantId: ctx.tenant.id,
        warrantyEndDate: { gte: now, lte: next30Days },
        status: { in: ["sold", "exchanged"] },
      },
    }),
    db.elecServiceRequest.count({
      where: {
        tenantId: ctx.tenant.id,
        status: { in: ["pending", "diagnosed", "in_progress", "escalated"] },
      },
    }),
    db.elecServiceRequest.groupBy({
      by: ["status"], where: { tenantId: ctx.tenant.id }, _count: true,
    }),
    db.elecServiceRequest.groupBy({
      by: ["priority"], where: { tenantId: ctx.tenant.id }, _count: true,
    }),
    db.elecServiceRequest.count({
      where: { tenantId: ctx.tenant.id, warrantyClaim: true },
    }),
    db.elecSale.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { saleDate: "desc" },
      take: 5,
      include: { product: { select: { name: true, brand: true } } },
    }),
    db.elecServiceRequest.findMany({
      where: {
        tenantId: ctx.tenant.id,
        status: { in: ["pending", "diagnosed", "in_progress", "escalated"] },
      },
      orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
      take: 10,
    }),
    db.elecProduct.findMany({
      where: {
        tenantId: ctx.tenant.id,
        stockQuantity: { lte: db.elecProduct.fields.reorderLevel },
      },
      orderBy: { stockQuantity: "asc" },
      take: 10,
      select: {
        id: true, name: true, brand: true, model: true, category: true,
        stockQuantity: true, reorderLevel: true, price: true,
      },
    }),
    db.elecSale.findMany({
      where: {
        tenantId: ctx.tenant.id,
        warrantyEndDate: { gte: now, lte: next30Days },
        status: { in: ["sold", "exchanged"] },
      },
      orderBy: { warrantyEndDate: "asc" },
      take: 10,
      select: {
        id: true, customerName: true, customerPhone: true, productName: true,
        warrantyEndDate: true, invoiceNumber: true,
      },
    }),
  ])

  // Revenue: sum of salePrice across sold/exchanged sales
  const revenueRows = await db.elecSale.findMany({
    where: { tenantId: ctx.tenant.id, status: { in: ["sold", "exchanged"] } },
    select: { salePrice: true },
  })
  const revenue = revenueRows.reduce((sum, s) => sum + s.salePrice, 0)

  // Inventory value (sum of price × stockQuantity)
  const allProductsForValue = await db.elecProduct.findMany({
    where: { tenantId: ctx.tenant.id },
    select: { price: true, stockQuantity: true },
  })
  const inventoryValue = allProductsForValue.reduce(
    (sum, p) => sum + p.price * p.stockQuantity,
    0
  )

  return json({
    summary: {
      totalProducts,
      lowStockCount,
      totalSales,
      warrantyExpiringCount,
      pendingServiceRequests,
      warrantyClaimCount,
      revenue,
      inventoryValue,
    },
    productsByCategory: productsByCategory.reduce((acc, c) => ({ ...acc, [c.category]: c._count }), {}),
    productsByBrand: productsByBrand.reduce((acc, b) => ({ ...acc, [b.brand]: b._count }), {}),
    salesByStatus: salesByStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    serviceRequestsByStatus: serviceRequestsByStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    serviceRequestsByPriority: serviceRequestsByPriority.reduce((acc, p) => ({ ...acc, [p.priority]: p._count }), {}),
    recentSales,
    pendingServiceRequests: pendingServiceRequestsList,
    lowStockProducts,
    warrantyExpiringSales,
  })
}
