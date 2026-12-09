import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { recordBillPayment } from "@/lib/kirana-bills"
import type { ExpensePaymentMode } from "@/lib/kirana-bank"
import { z } from "zod"

// ─── POST /api/v1/kirana/bills/[id]/payment ──────────────────────────────────
// Record a payment against a supplier bill. Atomically:
//   1. Fetches the bill (validates ownership + outstanding > 0).
//   2. Clamps payment to outstanding (no overpayment).
//   3. Updates Bill.paidAmount + outstandingAmount + recomputes paymentStatus.
//   4. Decrements Supplier.outstandingBalance (if supplier linked).
//   5. Records a CashbankTransaction (cash/bank outflow) — best-effort.
//
// Body: { amount, paymentMode: "cash"|"upi"|"card"|"bank_transfer",
//         bankAccountId?, reference?, paymentDate? }
const paymentSchema = z.object({
  amount: z.number().positive({ message: "amount must be positive" }),
  paymentMode: z.enum(["cash", "upi", "card", "bank_transfer"]),
  bankAccountId: z.string().optional(),
  reference: z.string().max(120).optional(),
  paymentDate: z.string().datetime().optional(),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const rawBody = await req.json().catch(() => ({}))
  const body: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(rawBody)) {
    if (v === null || v === "" || v === undefined) continue
    body[k] = v
  }
  const parsed = paymentSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const result = await recordBillPayment(ctx.tenant.id, id, {
      amount: parsed.data.amount,
      paymentMode: parsed.data.paymentMode as ExpensePaymentMode,
      bankAccountId: parsed.data.bankAccountId,
      reference: parsed.data.reference,
      paymentDate: parsed.data.paymentDate ? new Date(parsed.data.paymentDate) : undefined,
      createdBy: ctx.user.id,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_bill_payment_recorded",
        billId: id,
        billNo: result.billNo,
        paidThisTime: result.paidThisTime,
        outstandingAmount: result.outstandingAmount,
        paymentStatus: result.paymentStatus,
      },
    }).catch(() => {})

    return json({ payment: result }, 201)
  } catch (err: any) {
    const msg = err?.message || "Failed to record bill payment"
    if (/not found/i.test(msg)) return errorResponse(msg, 404)
    if (/already fully paid|must be positive|insufficient|not active/i.test(msg)) {
      return errorResponse(msg, 400)
    }
    return errorResponse(msg, 500)
  }
}
