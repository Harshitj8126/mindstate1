import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { updateBankAccount, type BankAccountPatch, type BankAccountType } from "@/lib/kirana-bank"
import { db } from "@/lib/db"
import { z } from "zod"

// ─── GET /api/v1/kirana/bank-accounts/[id] ───────────────────────────────────
// Fetch a single bank account with its currentBalance. Includes a recent
// transaction count for quick context.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const account = await db.bankAccount.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!account) return errorResponse("Bank account not found", 404)

  const transactionCount = await db.cashbankTransaction.count({
    where: {
      tenantId: ctx.tenant.id,
      OR: [{ fromAccountId: id }, { toAccountId: id }],
    },
  })

  return json({ bankAccount: account, transactionCount })
}

// ─── PUT /api/v1/kirana/bank-accounts/[id] ───────────────────────────────────
// Update bank account fields. For SECURITY, accountNumber is NOT editable
// here — if the user typed the wrong account number, they should deactivate
// this account and create a new one (preserving the audit trail of the
// original). bankName / accountType / branch / ifsc / status are editable.
const updateSchema = z.object({
  bankName: z.string().min(1).max(120).optional(),
  accountType: z.enum(["savings", "current", "overdraft", "loan"]).optional(),
  branch: z.string().max(120).nullable().optional(),
  ifsc: z.string().max(20).nullable().optional(),
  status: z.enum(["active", "inactive"]).optional(),
})

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const rawBody = await req.json().catch(() => ({}))
  const body: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(rawBody)) {
    if (v === undefined) continue
    if (v === "" && !["branch", "ifsc"].includes(k)) continue
    body[k] = v
  }
  // Hard-reject accountNumber changes — never trust the client to "forget" it.
  if ("accountNumber" in body) {
    return errorResponse(
      "accountNumber cannot be edited — deactivate this account and create a new one instead",
      422
    )
  }

  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const patch: BankAccountPatch = {}
  if (parsed.data.bankName !== undefined) patch.bankName = parsed.data.bankName
  if (parsed.data.accountType !== undefined) patch.accountType = parsed.data.accountType as BankAccountType
  if (parsed.data.branch !== undefined) patch.branch = parsed.data.branch
  if (parsed.data.ifsc !== undefined) patch.ifsc = parsed.data.ifsc
  if (parsed.data.status !== undefined) patch.status = parsed.data.status

  try {
    const bankAccount = await updateBankAccount(ctx.tenant.id, id, patch)
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: { action: "kirana_bank_account_updated", bankAccountId: id },
    }).catch(() => {})
    return json({ bankAccount })
  } catch (err: any) {
    const msg = err?.message || "Failed to update bank account"
    if (/not found/i.test(msg)) return errorResponse(msg, 404)
    return errorResponse(msg, 400)
  }
}

// ─── DELETE /api/v1/kirana/bank-accounts/[id] ────────────────────────────────
// Soft-delete: sets status="inactive" instead of hard-deleting. This preserves
// the audit trail — historical expenses / bills reference this BankAccount via
// FK (onDelete: SetNull), so hard-deleting would orphan those rows' bank
// linkage. Use PUT to reactivate later if needed.
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const existing = await db.bankAccount.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    select: { id: true, status: true, bankName: true },
  })
  if (!existing) return errorResponse("Bank account not found", 404)

  if (existing.status === "inactive") {
    return json({ bankAccountId: id, status: "inactive", alreadyInactive: true })
  }

  try {
    const bankAccount = await updateBankAccount(ctx.tenant.id, id, { status: "inactive" })
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: { action: "kirana_bank_account_deactivated", bankAccountId: id },
    }).catch(() => {})
    return json({ bankAccountId: id, status: bankAccount.status, deactivated: true })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to deactivate bank account", 500)
  }
}
