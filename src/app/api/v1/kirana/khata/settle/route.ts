import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { settleDue } from "@/lib/kirana-customer-ledger"
import { z } from "zod"

// ─── POST /api/v1/kirana/khata/settle ──────────────────────────────────────
// Settle a customer's khata balance. This is the khata-specific settle
// route (PRD §6 route 13 — "Settle khata balance (same as existing settle
// but with khata-specific metadata)"). It wraps the existing `settleDue`
// function with:
//   1. Retail-tenant gate (403 if businessType !== "retail").
//   2. Khata-specific audit event ("khata_settled" — the existing
//      customer-ledger/settle route incorrectly logs "session_started" +
//      "khaata_due_settled"; this route uses the correct event type).
//   3. The settleDue function itself now (Phase 3 gap-fix) enforces
//      tenantId on the customer lookup (cross-tenant isolation fix) +
//      updates the KhataBill.status to "paid"/"partial" + flips
//      khaataStatus from "overdue" back to "active" when the balance
//      reaches 0.
//
// Body: { customerId, amount, paymentMethod, notes? }
//
// Returns: { settled: true, ...SettleDueResult }
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "retail") {
    return errorResponse("Khata is only available for retail (kirana) businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const schema = z.object({
    customerId: z.string().min(1),
    amount: z.number().positive(),
    paymentMethod: z.enum(["cash", "upi", "card", "khaata", "bank_transfer"]),
    notes: z.string().max(500).optional(),
  })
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

    // ─── Phase 3 gap-fix (M11 + L5): correct audit event type ───────────────
    // The existing customer-ledger/settle route logs eventType="session_started"
    // (a copy-paste bug). This route logs "khata_settled" with the full
    // settlement metadata so the owner can see "X settled ₹Y of their khata"
    // in the analytics event stream.
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "khata_settled",
      properties: {
        customerId: parsed.data.customerId,
        amount: parsed.data.amount,
        paymentMethod: parsed.data.paymentMethod,
        newBalance: result.newBalance,
        settledBy: ctx.user.id,
        notes: parsed.data.notes ?? null,
      },
    }).catch(() => {})

    return json({ settled: true, ...result }, 200)
  } catch (err: any) {
    const msg = err?.message || "Failed to settle khata"
    if (/not found/i.test(msg)) return errorResponse(msg, 404)
    if (/exceeds outstanding/i.test(msg)) return errorResponse(msg, 409)
    return errorResponse(msg, 400)
  }
}
