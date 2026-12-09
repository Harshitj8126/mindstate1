import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { getChartOfAccounts, seedChartOfAccounts } from "@/lib/kirana-accounting"

// ─── GET /api/v1/kirana/accounting/chart-of-accounts ─────────────────────────
// List the tenant's chart of accounts. Auto-seeds the default 18-account
// Indian chart on first call (idempotent — returns the existing chart if
// already seeded).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    // Ensure the chart is seeded — first call creates it; subsequent calls
    // are a no-op (the lib checks existing first).
    const accounts = await seedChartOfAccounts(ctx.tenant.id)
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_accounting_coa_fetched",
        count: accounts.length,
      },
    }).catch(() => {})
    return json({ accounts, count: accounts.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch chart of accounts", 500)
  }
}
