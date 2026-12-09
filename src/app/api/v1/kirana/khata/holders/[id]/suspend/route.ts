import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { suspendKhata } from "@/lib/kirana/khata-request-service"
import { z } from "zod"

// ─── POST /api/v1/kirana/khata/holders/[id]/suspend ────────────────────────
// Owner-facing suspension of a khata holder. Flips Customer.khaataStatus
// from "active" to "suspended" with a required reason. The customer's
// outstanding khaataBalance is preserved — they just can't place new
// online orders on credit until they settle or the owner reactivates.
//
// Body: { reason: string } — required, max 500 chars.
//
// Returns: KhataStatusResult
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
    reason: z.string().min(1, "A suspension reason is required").max(500),
  })
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const result = await suspendKhata({
      tenantId: ctx.tenant.id,
      customerId: params.id,
      reason: parsed.data.reason,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "khata_suspended",
      properties: {
        customerId: params.id,
        reason: parsed.data.reason,
        suspendedBy: ctx.user.id,
      },
    }).catch(() => {})

    return json(result, 200)
  } catch (err: any) {
    const msg = err?.message || "Failed to suspend khata"
    if (/not found/i.test(msg)) return errorResponse(msg, 404)
    if (/already suspended|no active khata/i.test(msg)) return errorResponse(msg, 409)
    return errorResponse(msg, 400)
  }
}
