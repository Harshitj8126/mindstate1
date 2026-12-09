import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import {
  createBankAccount,
  getBankAccounts,
  type BankAccountType,
} from "@/lib/kirana-bank"
import { z } from "zod"

// ─── GET /api/v1/kirana/bank-accounts?includeInactive=true ───────────────────
// List bank accounts for the tenant. By default returns only active accounts;
// pass includeInactive=true to include deactivated accounts (for the audit
// history).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const includeInactive = req.nextUrl.searchParams.get("includeInactive") === "true"

  try {
    const accounts = await getBankAccounts(ctx.tenant.id, includeInactive)
    return json({ bankAccounts: accounts, total: accounts.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch bank accounts", 500)
  }
}

// ─── POST /api/v1/kirana/bank-accounts ───────────────────────────────────────
// Create a new bank account. currentBalance is initialized to openingBalance.
//
// Body: { bankName, accountNumber, accountType?: "savings"|"current"|"overdraft"|"loan",
//         branch?, ifsc?, openingBalance? }
const createSchema = z.object({
  bankName: z.string().min(1).max(120),
  accountNumber: z.string().min(1).max(40),
  accountType: z.enum(["savings", "current", "overdraft", "loan"]).optional(),
  branch: z.string().max(120).optional(),
  ifsc: z.string().max(20).optional(),
  openingBalance: z.number().nonnegative().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const rawBody = await req.json().catch(() => ({}))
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
    const bankAccount = await createBankAccount(ctx.tenant.id, {
      bankName: parsed.data.bankName,
      accountNumber: parsed.data.accountNumber,
      accountType: parsed.data.accountType as BankAccountType | undefined,
      branch: parsed.data.branch,
      ifsc: parsed.data.ifsc,
      openingBalance: parsed.data.openingBalance,
    })
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_bank_account_created",
        bankAccountId: bankAccount.id,
        bankName: bankAccount.bankName,
        openingBalance: bankAccount.openingBalance,
      },
    }).catch(() => {})
    return json({ bankAccount }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create bank account", 400)
  }
}
