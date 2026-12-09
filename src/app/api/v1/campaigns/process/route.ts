import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { processCampaignSteps, processCampaignStepsForAllTenants } from "@/lib/campaign-engine"
import { z } from "zod"

// ─── POST /api/v1/campaigns/process ─────────────────────────────────────────
// Manually trigger the campaign step processor. This is the same code path
// that the scheduler's `campaign_step_processor` job runs hourly, exposed as
// a manual button so the owner can drain due steps immediately (useful for
// testing newly-cloned templates).
//
// Body:
//   { allTenants?: boolean } — admin/debug: run for ALL active tenants.
//   Default: only the authenticated tenant's campaigns.
//
// Returns a structured summary per tenant: checked / sent / skipped / failed /
// completed / conditionBlocked counts + per-enrollment details.
const schema = z.object({
  allTenants: z.boolean().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    if (parsed.data.allTenants) {
      // All-tenant sweep — useful for an admin dashboard button. We don't
      // restrict by role here for v1; the route is still auth-protected.
      const result = await processCampaignStepsForAllTenants()
      await logEvent({
        tenantId: ctx.tenant.id,
        eventType: "session_started",
        properties: {
          action: "campaign_process_all_tenants",
          tenantsProcessed: result.tenantsProcessed,
          totalSent: result.totalSent,
          totalCompleted: result.totalCompleted,
          totalFailed: result.totalFailed,
        },
      }).catch(() => {})
      return json({ result })
    }

    const result = await processCampaignSteps(ctx.tenant.id)
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "campaign_process_manual",
        checked: result.checked,
        sent: result.sent,
        skipped: result.skipped,
        failed: result.failed,
        completed: result.completed,
        conditionBlocked: result.conditionBlocked,
      },
    }).catch(() => {})

    return json({ result })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to process campaign steps", 500)
  }
}
