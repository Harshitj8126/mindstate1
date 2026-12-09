// Admin marketplace orders — list with filters (all tenants, tenantId filter)
import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { listAllOrders } from "@/lib/order-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "marketplace_orders", "read")
  const sp = req.nextUrl.searchParams
  const dateFrom = sp.get("dateFrom") ? new Date(sp.get("dateFrom")!) : undefined
  const dateTo = sp.get("dateTo") ? new Date(sp.get("dateTo")!) : undefined
  const result = await listAllOrders(
    {
      tenantId: sp.get("tenantId") || undefined,
      orderState: sp.get("orderState") || undefined,
      paymentStatus: sp.get("paymentStatus") || undefined,
      dateFrom,
      dateTo,
      search: sp.get("search") || undefined,
    },
    {
      limit: Number(sp.get("limit") || 50),
      offset: Number(sp.get("offset") || 0),
    },
  )
  return adminJson(result)
}
