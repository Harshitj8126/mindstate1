import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { approveKhataRequest, MIN_ONLINE_KHATA_LIMIT, MAX_ONLINE_KHATA_LIMIT } from "@/lib/kirana/khata-request-service"
import { z } from "zod"

// ─── POST /api/v1/kirana/khata/requests/[id]/approve ────────────────────────
// Owner-approval flow. Approves a pending KhataRequest, sets the customer's
// creditLimit + khaataStatus="active", and sends a WhatsApp notification to
// the customer.
//
// Body: { approvedLimit: number } — ₹500 minimum, ₹50,000 maximum (enforced
// by the service — see Critical Do Not #4 in the PRD).
//
// Returns: { request: KhataRequestRow, customerStatus: KhataStatusResult }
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
    approvedLimit: z.number().positive(),
  })
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  if (parsed.data.approvedLimit < MIN_ONLINE_KHATA_LIMIT) {
    return errorResponse(
      `approvedLimit must be at least ₹${MIN_ONLINE_KHATA_LIMIT} (Critical Do Not #4 — do not set creditLimit below the minimum)`,
      422
    )
  }
  if (parsed.data.approvedLimit > MAX_ONLINE_KHATA_LIMIT) {
    return errorResponse(
      `approvedLimit cannot exceed ₹${MAX_ONLINE_KHATA_LIMIT} for online khata`,
      422
    )
  }

  try {
    const result = await approveKhataRequest({
      tenantId: ctx.tenant.id,
      requestId: params.id,
      approvedLimit: parsed.data.approvedLimit,
      approvedBy: ctx.user.id,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "khata_request_approved",
      properties: {
        requestId: params.id,
        customerId: result.request.customerId,
        approvedLimit: parsed.data.approvedLimit,
        approvedBy: ctx.user.id,
      },
    }).catch(() => {})

    return json(result, 200)
  } catch (err: any) {
    const msg = err?.message || "Failed to approve khata request"
    if (/not found/i.test(msg)) return errorResponse(msg, 404)
    if (/already status|not enabled|retail only/i.test(msg)) {
      return errorResponse(msg, 409)
    }
    return errorResponse(msg, 400)
  }
}
