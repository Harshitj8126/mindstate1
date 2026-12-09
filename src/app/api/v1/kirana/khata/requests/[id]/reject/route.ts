import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { rejectKhataRequest } from "@/lib/kirana/khata-request-service"
import { z } from "zod"

// ─── POST /api/v1/kirana/khata/requests/[id]/reject ─────────────────────────
// Owner-rejection flow. Rejects a pending KhataRequest with an optional
// reason + sends a WhatsApp notification to the customer.
//
// Body: { rejectionReason?: string } — optional, max 500 chars.
//
// Returns: { request: KhataRequestRow }
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "retail") {
    return errorResponse("Khata is only available for retail (kirana) businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const schema = z.object({
    rejectionReason: z.string().max(500).optional(),
  })
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const request = await rejectKhataRequest({
      tenantId: ctx.tenant.id,
      requestId: params.id,
      rejectionReason: parsed.data.rejectionReason,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "khata_request_rejected",
      properties: {
        requestId: params.id,
        customerId: request.customerId,
        reason: parsed.data.rejectionReason ?? null,
      },
    }).catch(() => {})

    return json({ request }, 200)
  } catch (err: any) {
    const msg = err?.message || "Failed to reject khata request"
    if (/not found/i.test(msg)) return errorResponse(msg, 404)
    if (/already status/i.test(msg)) return errorResponse(msg, 409)
    return errorResponse(msg, 400)
  }
}
