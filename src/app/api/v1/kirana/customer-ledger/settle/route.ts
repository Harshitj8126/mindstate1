import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { settleDue } from "@/lib/kirana-customer-ledger"
import { z } from "zod"

// ─── POST /api/v1/kirana/customer-ledger/settle ───────────────────────────────
// Settle (part of) a customer's outstanding khaata due. Records a
// due_adjustment ledger entry + decrements the customer's khaataBalance.
//
// Body: { customerId, amount, paymentMethod, notes? }
const schema = z.object({
  customerId: z.string().min(1),
  amount: z.number().positive(),
  paymentMethod: z.enum(["cash", "upi", "card", "khaata", "bank_transfer"]),
  notes: z.string().max(500).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const result = await settleDue(
      ctx.tenant.id,
      parsed.data.customerId,
      parsed.data.amount,
      parsed.data.paymentMethod,
      parsed.data.notes
    )

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "khaata_due_settled",
        customerId: parsed.data.customerId,
        amount: parsed.data.amount,
        paymentMethod: parsed.data.paymentMethod,
        ledgerEntryId: result.ledgerEntryId,
      },
    }).catch(() => {})

    return json({ settled: true, ...result }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to settle due", 500)
  }
}
