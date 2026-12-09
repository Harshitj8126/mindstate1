import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { reactivateKhata } from "@/lib/kirana/khata-request-service"

// ─── POST /api/v1/kirana/khata/holders/[id]/reactivate ─────────────────────
// Owner-facing reactivation of a suspended khata holder. Flips
// Customer.khaataStatus from "suspended" back to "active" + clears the
// suspension metadata. The customer's outstanding khaataBalance + creditLimit
// are preserved.
//
// No body required.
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

  try {
    const result = await reactivateKhata({
      tenantId: ctx.tenant.id,
      customerId: params.id,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "khata_reactivated",
      properties: {
        customerId: params.id,
        reactivatedBy: ctx.user.id,
      },
    }).catch(() => {})

    return json(result, 200)
  } catch (err: any) {
    const msg = err?.message || "Failed to reactivate khata"
    if (/not found/i.test(msg)) return errorResponse(msg, 404)
    if (/not suspended/i.test(msg)) return errorResponse(msg, 409)
    return errorResponse(msg, 400)
  }
}
