import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import {
  getJournalEntries,
  postJournalEntry,
  type JournalLineInput,
} from "@/lib/kirana-accounting"
import { z } from "zod"

// ─── GET /api/v1/kirana/accounting/journal-entries?from=&to=&referenceType=&referenceId=&limit=&offset= ──
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const referenceType = params.get("referenceType") || undefined
  const referenceId = params.get("referenceId") || undefined
  const fromStr = params.get("from")
  const toStr = params.get("to")
  const limit = Math.min(1000, Math.max(1, Number(params.get("limit") || 100)))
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
    const result = await getJournalEntries(ctx.tenant.id, {
      from,
      to,
      referenceType,
      referenceId,
      limit,
      offset,
    })
    return json({ ...result, limit, offset })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch journal entries", 500)
  }
}

// ─── POST /api/v1/kirana/accounting/journal-entries ──────────────────────────
// Manually post a journal entry. Body:
//   { description, referenceType?, referenceId?, financialPeriodId?,
//     lines: [{ accountCode, debit, credit, description? }] }
const lineSchema = z.object({
  accountCode: z.string().min(1).max(20),
  debit: z.number().nonnegative().default(0),
  credit: z.number().nonnegative().default(0),
  description: z.string().max(300).optional(),
})

const postSchema = z.object({
  description: z.string().min(1).max(500),
  referenceType: z.string().max(40).optional(),
  referenceId: z.string().max(80).optional(),
  financialPeriodId: z.string().optional(),
  entryDate: z.string().datetime().optional(),
  lines: z.array(lineSchema).min(1).max(50),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const rawBody = await req.json().catch(() => ({}))
  const body: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(rawBody)) {
    if (v === undefined || v === "") continue
    body[k] = v
  }
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const entry = await postJournalEntry(ctx.tenant.id, {
      description: parsed.data.description,
      referenceType: parsed.data.referenceType,
      referenceId: parsed.data.referenceId,
      financialPeriodId: parsed.data.financialPeriodId,
      entryDate: parsed.data.entryDate ? new Date(parsed.data.entryDate) : undefined,
      lines: parsed.data.lines as JournalLineInput[],
      createdBy: ctx.user.id,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_accounting_journal_posted",
        entryId: entry.id,
        entryNumber: entry.entryNumber,
        totalDebit: entry.totalDebit,
        totalCredit: entry.totalCredit,
      },
    }).catch(() => {})

    return json({ entry }, 201)
  } catch (err: any) {
    const msg = err?.message || "Failed to post journal entry"
    if (/not found|not balanced|cannot|closed|negative/i.test(msg)) {
      return errorResponse(msg, 400)
    }
    return errorResponse(msg, 500)
  }
}
