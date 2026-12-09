import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { retryDelivery } from "@/lib/webhook-service"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/dev/webhooks/deliveries/[id]/retry — manually retry a failed
// delivery. Resets the row to "pending" + attempts=0 and immediately attempts
// delivery again. Works on rows in any status (pending/delivered/failed/retrying).

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireDevAccess(req, "webhooks:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const { id } = await params
  try {
    const result = await retryDelivery(ctx.tenant.id, id)
    return json(result)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to retry delivery", 400)
  }
}
