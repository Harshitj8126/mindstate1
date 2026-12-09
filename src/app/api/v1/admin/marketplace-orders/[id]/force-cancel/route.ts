// Admin marketplace orders: force-cancel (audited)
import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { forceCancelOrder } from "@/lib/order-service"
import { writeAdminAuditLog } from "@/lib/admin/audit-log-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "marketplace_orders", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const reason = String(body.reason || "Admin force-cancel").slice(0, 500)
  const result = await forceCancelOrder(ctx.adminUser.id, id, reason)
  if (!result.ok) return adminErrorResponse(result.error || "Failed to force-cancel", 400)
  await writeAdminAuditLog({
    adminUserId: ctx.adminUser.id,
    actionType: "marketplace_order_force_cancel",
    targetType: "marketplace_order",
    targetId: id,
    reason,
    metadata: { orderState: result.orderState },
    ip: ctx.ip,
    userAgent: ctx.userAgent,
  }).catch((e) => console.error("[admin-marketplace-orders] audit log failed:", e))
  return adminJson(result)
}
