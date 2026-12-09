import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { createExpense, getExpenses } from "@/lib/kirana-expenses"
import type { ExpensePaymentMode } from "@/lib/kirana-bank"
import { z } from "zod"

// ─── GET /api/v1/kirana/expenses?from=&to=&categoryId=&paymentMode=&status=&limit=&offset= ──
// List expenses for the tenant with optional date / category / payment-mode
// filters. Each expense row is joined with its category name.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const fromStr = params.get("from")
  const toStr = params.get("to")
  const categoryId = params.get("categoryId") || undefined
  const paymentMode = (params.get("paymentMode") as ExpensePaymentMode | null) || undefined
  const status = params.get("status") || undefined
  const limit = Math.min(1000, Math.max(1, Number(params.get("limit") || 50)))
  const offset = Math.max(0, Number(params.get("offset") || 0))

  let from: Date | undefined
  let to: Date | undefined
  if (fromStr) {
    from = new Date(fromStr)
    if (isNaN(from.getTime())) return errorResponse("Invalid 'from' date", 422)
  }
  if (toStr) {
    to = new Date(toStr)
    if (isNaN(to.getTime())) return errorResponse("Invalid 'to' date", 422)
  }

  try {
    const result = await getExpenses(ctx.tenant.id, {
      from,
      to,
      categoryId,
      paymentMode,
      status,
      limit,
      offset,
    })
    return json({ ...result, limit, offset })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch expenses", 500)
  }
}

// ─── POST /api/v1/kirana/expenses ────────────────────────────────────────────
// Record a business expense. Atomically:
//   1. Validates category (if provided) + bank account (if bank mode) + balance.
//   2. Creates the Expense row.
//   3. Decrements BankAccount.currentBalance (if bank used).
//   4. Records a CashbankTransaction (cash/bank ledger) — best-effort.
//
// Body: { categoryId?, amount, description, paymentMode: "cash"|"upi"|"card"|"bank_transfer",
//         bankAccountId?, referenceNumber?, expenseDate?, notes? }
const createSchema = z.object({
  categoryId: z.string().optional(),
  amount: z.number().positive({ message: "amount must be positive" }),
  description: z.string().min(1).max(500),
  paymentMode: z.enum(["cash", "upi", "card", "bank_transfer"]),
  bankAccountId: z.string().optional(),
  referenceNumber: z.string().max(120).optional(),
  expenseDate: z.string().datetime().optional(),
  notes: z.string().max(1000).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const rawBody = await req.json().catch(() => ({}))
  // Strip null/empty-string from optional fields.
  const body: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(rawBody)) {
    if (v === null || v === "" || v === undefined) continue
    body[k] = v
  }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const expense = await createExpense(ctx.tenant.id, {
      categoryId: parsed.data.categoryId,
      amount: parsed.data.amount,
      description: parsed.data.description,
      paymentMode: parsed.data.paymentMode,
      bankAccountId: parsed.data.bankAccountId,
      referenceNumber: parsed.data.referenceNumber,
      expenseDate: parsed.data.expenseDate ? new Date(parsed.data.expenseDate) : undefined,
      notes: parsed.data.notes,
      createdBy: ctx.user.id,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_expense_created",
        expenseId: expense.id,
        amount: expense.amount,
        paymentMode: expense.paymentMode,
      },
    }).catch(() => {})

    return json({ expense }, 201)
  } catch (err: any) {
    const msg = err?.message || "Failed to create expense"
    if (/not found|insufficient|not active/i.test(msg)) return errorResponse(msg, 400)
    return errorResponse(msg, 500)
  }
}
