import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { listDeliveries } from "@/lib/webhook-service"

export const runtime = "nodejs"
export const maxDuration = 10

// GET /api/v1/dev/webhooks/deliveries — list delivery history.
// Query params: endpointId?, status?, eventType?, page?, pageSize?

export async function GET(req: NextRequest) {
  const guard = await requireDevAccess(req, "webhooks:read")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const sp = req.nextUrl.searchParams
  const result = await listDeliveries(ctx.tenant.id, {
    endpointId: sp.get("endpointId") || undefined,
    status: sp.get("status") || undefined,
    eventType: sp.get("eventType") || undefined,
    page: parseInt(sp.get("page") || "1", 10),
    pageSize: parseInt(sp.get("pageSize") || "50", 10),
  })
  return json(result)
}
