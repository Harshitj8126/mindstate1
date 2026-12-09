import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { transferFunds } from "@/lib/kirana-bank"
import { z } from "zod"

// ─── POST /api/v1/kirana/bank-accounts/transfer ──────────────────────────────
// Transfer funds between two bank accounts (source → destination). The
// transfer is wrapped in db.$transaction so the books can never go out of sync:
//   1. Fetches both accounts inside the tx (consistent snapshot).
//   2. Validates source is active + has sufficient balance.
//   3. Validates destination is active.
//   4. Atomically decrements source + increments destination.
//   5. Race-guards against negative source balance.
//   6. Writes a CashbankTransaction row (type="transfer") inside the same tx.
//
// Body: { fromAccountId, toAccountId, amount, description?, reference? }
const transferSchema = z.object({
  fromAccountId: z.string().min(1),
  toAccountId: z.string().min(1),
  amount: z.number().positive({ message: "amount must be positive" }),
  description: z.string().max(500).optional(),
  reference: z.string().max(120).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = transferSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const result = await transferFunds(ctx.tenant.id, {
      fromAccountId: parsed.data.fromAccountId,
      toAccountId: parsed.data.toAccountId,
      amount: parsed.data.amount,
      description: parsed.data.description,
      reference: parsed.data.reference,
      createdBy: ctx.user.id,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_funds_transferred",
        transactionId: result.transactionId,
        fromAccountId: parsed.data.fromAccountId,
        toAccountId: parsed.data.toAccountId,
        amount: parsed.data.amount,
      },
    }).catch(() => {})

    return json({ ...result }, 201)
  } catch (err: any) {
    const msg = err?.message || "Failed to transfer funds"
    if (/not found|not active|insufficient|must differ/i.test(msg)) {
      return errorResponse(msg, 400)
    }
    return errorResponse(msg, 500)
  }
}
