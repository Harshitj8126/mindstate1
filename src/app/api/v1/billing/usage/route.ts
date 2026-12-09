import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { getUsageSummary, listUsageAddons } from "@/lib/usage-tracker"
import { AI_EMPLOYEE_TIER_LIST, getAiEmployeeTier, USAGE_ADDONS } from "@/lib/plans"

// ─── GET /api/v1/billing/usage ──────────────────────────────────────────────
// Returns the current month's usage summary for the tenant:
//   - per-metric usage vs limit (queries, broadcasts, content_generation, voice_queries, storage_mb)
//   - projected monthly cost breakdown (base tier + extra role add-ons + usage overages)
//   - active AI Employee roles with included-in-tier flag + monthlyFee
//   - available usage add-ons (with their per-unit price)
//   - reference to all 4 AI Employee tiers for the upgrade CTA
//
// Used by the billing dashboard tab to render the usage bars + cost breakdown.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    const summary = await getUsageSummary(ctx.tenant.id)

    // For each metric, surface the matching add-on (so the UI can show the
    // price per unit + the projected overage cost in one row).
    const addonsByMetric = new Map(USAGE_ADDONS.map((a) => [a.metric, a]))
    const metricsWithAddons = (Object.values(summary.metrics) as Array<typeof summary.metrics[keyof typeof summary.metrics]>).map((m) => ({
      ...m,
      addon: addonsByMetric.get(m.metric as any) ?? null,
    }))

    return json({
      tenantId: ctx.tenant.id,
      monthKey: summary.monthKey,
      tier: summary.tier,
      isAiEmployeeTier: summary.isAiEmployeeTier,
      aiTier: getAiEmployeeTier(summary.tier) ?? null,
      metrics: metricsWithAddons,
      cost: summary.cost,
      activeRoles: summary.activeRoles,
      addons: listUsageAddons(),
      aiTiers: AI_EMPLOYEE_TIER_LIST,
    })
  } catch (e: any) {
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: { action: "usage_summary_failed", error: String(e?.message ?? e) },
    }).catch(() => {})
    return errorResponse(`Failed to compute usage summary: ${e?.message ?? e}`, 500)
  }
}
