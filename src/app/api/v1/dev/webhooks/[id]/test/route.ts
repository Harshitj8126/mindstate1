import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { testWebhook } from "@/lib/webhook-service"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/dev/webhooks/[id]/test — send a synthetic test event to the
// endpoint and return the delivery result. The test event has event_type="test"
// and maxAttempts=1 (no retry on failure) so the caller gets a fast result.

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireDevAccess(req, "webhooks:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const { id } = await params
  try {
    const result = await testWebhook(ctx.tenant.id, id)
    return json(result)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to test webhook", 400)
  }
}
