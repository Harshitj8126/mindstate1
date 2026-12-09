import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { runScheduledTicks, runRoleForTenant } from "@/lib/ai-employee-scheduler"

export const runtime = "nodejs"
export const maxDuration = 120

// GET /api/v1/ops/ai-employee/tick?secret=...&roleId=...&tenantId=...
//
// If no roleId/tenantId: runs all due roles for all active tenants (cron mode)
// If roleId + tenantId: runs a specific role for a specific tenant (manual mode)
export async function GET(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.AI_EMPLOYEE_CRON_SECRET

  // Auth: accept either the cron secret OR a valid user session
  if (expected && secret !== expected) {
    // Try session auth as fallback
    const { getAuthContext } = await import("@/lib/api-helpers")
    const ctx = await getAuthContext(req)
    if (!ctx) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    // Session auth: only allow manual mode (specific role + tenant)
    const roleId = req.nextUrl.searchParams.get("roleId")
    const tenantId = req.nextUrl.searchParams.get("tenantId") || ctx.tenant.id

    if (!roleId) {
      return NextResponse.json({ error: "roleId required for session auth" }, { status: 400 })
    }

    try {
      const result = await runRoleForTenant(tenantId, roleId)
      return NextResponse.json({ ok: true, result })
    } catch (err: any) {
      return NextResponse.json({ error: err?.message }, { status: 500 })
    }
  }

  // Cron mode: run all due roles
  try {
    const result = await runScheduledTicks()
    return NextResponse.json({
      ok: true,
      tenantsProcessed: result.tenantsProcessed,
      rolesRun: result.rolesRun,
      totalActions: result.totalActions,
      totalProposals: result.totalProposals,
      errors: result.totalErrors,
      results: result.results.map(r => ({
        role: r.roleName,
        tenant: r.tenantId,
        actions: r.actionsExecuted,
        proposals: r.proposalsCreated,
        events: r.eventsEmitted,
        errors: r.errors,
        durationMs: r.duration,
      })),
    })
  } catch (err: any) {
    console.error("[ai-employee/tick] failed:", err)
    return NextResponse.json({ error: "Tick failed", message: err?.message }, { status: 500 })
  }
}
