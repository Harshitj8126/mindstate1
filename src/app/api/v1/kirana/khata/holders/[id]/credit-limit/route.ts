import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import {
  updateKhataCreditLimit,
  MIN_ONLINE_KHATA_LIMIT,
  MAX_ONLINE_KHATA_LIMIT,
} from "@/lib/kirana/khata-request-service"
import { z } from "zod"

// ─── PATCH /api/v1/kirana/khata/holders/[id]/credit-limit ──────────────────
// Owner-facing update of a khata holder's creditLimit. Used by the
// dashboard's "Edit Credit Limit" action on the holder-detail drawer.
//
// Body: { creditLimit: number } — ₹500 minimum, ₹50,000 maximum. Cannot be
// less than the customer's current khaataBalance (otherwise they'd
// immediately be over their limit).
//
// Returns: KhataStatusResult = { status, khaataBalance, creditLimit, availableCredit, khaataEnabled }
export async function PATCH(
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
    creditLimit: z.number().positive(),
  })
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  if (parsed.data.creditLimit < MIN_ONLINE_KHATA_LIMIT) {
    return errorResponse(
      `creditLimit must be at least ₹${MIN_ONLINE_KHATA_LIMIT} (online khata minimum)`,
      422
    )
  }
  if (parsed.data.creditLimit > MAX_ONLINE_KHATA_LIMIT) {
    return errorResponse(
      `creditLimit cannot exceed ₹${MAX_ONLINE_KHATA_LIMIT} for online khata`,
      422
    )
  }

  try {
    const result = await updateKhataCreditLimit({
      tenantId: ctx.tenant.id,
      customerId: params.id,
      creditLimit: parsed.data.creditLimit,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "khata_credit_limit_updated",
      properties: {
        customerId: params.id,
        newCreditLimit: parsed.data.creditLimit,
        updatedBy: ctx.user.id,
      },
    }).catch(() => {})

    return json(result, 200)
  } catch (err: any) {
    const msg = err?.message || "Failed to update credit limit"
    if (/not found/i.test(msg)) return errorResponse(msg, 404)
    if (/cannot be less than/i.test(msg)) return errorResponse(msg, 409)
    return errorResponse(msg, 400)
  }
}
