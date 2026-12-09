import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

// Consumer-facing orders list — uses consumerId query param + tenant from auth
// context to scope to the calling MSME tenant.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const consumerId = url.searchParams.get("consumerId")
  if (!consumerId) return errorResponse("consumerId query param is required", 422)
  const status = url.searchParams.get("status")
  const page = parseInt(url.searchParams.get("page") || "1", 10)
  const pageSize = parseInt(url.searchParams.get("pageSize") || "24", 10)
  try {
    const where: any = { tenantId: ctx.tenant.id, consumerId }
    if (status) where.fulfillmentStatus = status
    const [orders, total] = await Promise.all([
      db.msmeEcomOrder.findMany({ where, skip: (page - 1) * pageSize, take: pageSize, orderBy: { createdAt: "desc" }, include: { orderItems: true } }),
      db.msmeEcomOrder.count({ where }),
    ])
    return json({ orders, total, page, pageSize })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list consumer orders", 422)
  }
}
