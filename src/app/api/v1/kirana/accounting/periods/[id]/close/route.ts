import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { closeFinancialPeriod } from "@/lib/kirana-accounting"

// ─── POST /api/v1/kirana/accounting/periods/[id]/close ───────────────────────
// Close a financial period. Once closed, no further JournalEntries can be
// posted against it (postJournalEntry checks the period status).
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  try {
    const period = await closeFinancialPeriod(ctx.tenant.id, id)

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_accounting_period_closed",
        periodId: period.id,
        name: period.name,
      },
    }).catch(() => {})

    return json({ period })
  } catch (err: any) {
    const msg = err?.message || "Failed to close financial period"
    if (/not found/i.test(msg)) return errorResponse(msg, 404)
    if (/already closed/i.test(msg)) return errorResponse(msg, 400)
    return errorResponse(msg, 500)
  }
}
