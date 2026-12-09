// Admin marketplace order detail with status history
import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { db } from "@/lib/db"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "marketplace_orders", "read")
  const { id } = await params
  const order = await db.marketplaceOrder.findUnique({ where: { id } })
  if (!order) return adminErrorResponse("Order not found", 404)
  // MarketplaceOrder has no Prisma relation to Tenant — fetch separately.
  const [tenant, history] = await Promise.all([
    db.tenant.findUnique({
      where: { id: order.tenantId },
      select: { id: true, name: true, businessType: true, state: true },
    }),
    db.orderStatusHistory.findMany({ where: { orderId: id }, orderBy: { createdAt: "asc" } }),
  ])
  return adminJson({ order: { ...order, tenant }, history })
}
