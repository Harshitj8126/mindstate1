import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listDeliveries } from "@/lib/delivery-tracker"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/delivery/list?status=active|delivered|cancelled&limit=50
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const statusParam = req.nextUrl.searchParams.get("status")
  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") || "50"), 200)

  let status: string[] | undefined
  if (statusParam === "active") {
    status = ["created", "assigned", "picked_up", "en_route"]
  } else if (statusParam === "delivered") {
    status = ["delivered"]
  } else if (statusParam === "cancelled") {
    status = ["cancelled"]
  } else if (statusParam && statusParam !== "all") {
    status = [statusParam]
  }

  const deliveries = await listDeliveries({
    tenantId: ctx.tenant.id,
    status,
    limit,
  })

  return json({ deliveries, count: deliveries.length })
}
