import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listDeliveries } from "@/lib/delivery-tracker"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/delivery/active — returns only deliveries currently being fulfilled.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const deliveries = await listDeliveries({
    tenantId: ctx.tenant.id,
    status: ["created", "assigned", "picked_up", "en_route"],
    limit: 50,
  })

  return json({ deliveries, count: deliveries.length })
}
