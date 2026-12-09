import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  getIndustryProactiveConfig,
  runIndustryActions,
  runIndustryDailyActions,
  runIndustryWeeklyActions,
  listIndustryProactiveConfigs,
  type IndustryRunResult,
} from "@/lib/industry-proactive"
import { db } from "@/lib/db"
import { z } from "zod"

// ─── GET /api/v1/proactive/industry ────────────────────────────────────────
// Returns the proactive config (dailyActions + weeklyActions + broadcastTemplates
// + recommendationPatterns) for the authenticated tenant's industry. Optional
// query `?industry=<type>` returns the config for that industry instead (useful
// for the dashboard's "Explore other industries" view).
//
// Query params:
//   - industry?: string  — override (e.g. "restaurant")
//   - all?: "true"        — return all 10 industry configs (for admin/marketing views)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const url = new URL(req.url)
  const allParam = url.searchParams.get("all")
  const industryParam = url.searchParams.get("industry")

  if (allParam === "true") {
    return json({ industries: listIndustryProactiveConfigs() })
  }

  const businessType = industryParam || ctx.tenant.businessType
  const config = getIndustryProactiveConfig(businessType)

  // Also pull today's run history so the UI can show what already ran today
  const startOfDay = new Date()
  startOfDay.setHours(0, 0, 0, 0)
  const [broadcastsToday, dispatchesToday, proposalsToday, reportsThisWeek] = await Promise.all([
    db.broadcast.count({
      where: { tenantId: ctx.tenant.id, aiGenerated: true, createdAt: { gte: startOfDay } },
    }),
    db.reminderDispatch.count({
      where: { tenantId: ctx.tenant.id, createdAt: { gte: startOfDay } },
    }),
    db.aiActionProposal.count({
      where: { tenantId: ctx.tenant.id, createdAt: { gte: startOfDay } },
    }),
    db.insightReport.count({
      where: {
        tenantId: ctx.tenant.id,
        reportType: "weekly",
        createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
      },
    }),
  ])

  return json({
    industry: config.industry,
    label: config.label,
    config,
    todayActivity: {
      broadcastsCreated: broadcastsToday,
      dispatchesCreated: dispatchesToday,
      proposalsCreated: proposalsToday,
      weeklyReportsThisWeek: reportsThisWeek,
    },
  })
}

// ─── POST /api/v1/proactive/industry ───────────────────────────────────────
// Manually trigger industry-specific proactive actions for the tenant. Body:
//   {
//     actions: ["restaurant.daily_special", "restaurant.check_sold_out"],
//     includeWeekly: false   // also run weeklyActions (default false)
//     runAll: true           // run all dailyActions + weeklyActions for the industry
//   }
//
// The endpoint always uses the tenant's actual businessType — clients cannot
// override the industry (would be a security/authz hole).
const schema = z.object({
  actions: z.array(z.string()).optional(),
  includeWeekly: z.boolean().optional().default(false),
  runAll: z.boolean().optional().default(false),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({ runAll: true }))
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const onlyActions = parsed.data.runAll ? undefined : parsed.data.actions
  if (!onlyActions && !parsed.data.runAll && !parsed.data.includeWeekly) {
    return errorResponse("Provide actions[], runAll=true, or includeWeekly=true", 422)
  }

  let result: IndustryRunResult
  try {
    result = await runIndustryActions(ctx.tenant.id, {
      onlyActions,
      includeWeekly: parsed.data.includeWeekly || parsed.data.runAll,
    })
  } catch (e: any) {
    return errorResponse(e?.message || "Industry actions failed", 500)
  }

  // Audit trail: OwnerCommand row
  await db.ownerCommand.create({
    data: {
      tenantId: ctx.tenant.id,
      rawCommand: `run industry actions (${ctx.tenant.businessType}): ${
        onlyActions ? onlyActions.join(", ") : "all"
      }${parsed.data.includeWeekly ? " + weekly" : ""}`,
      parsedIntent: "industry_proactive_run",
      parsedParams: JSON.stringify({
        industry: ctx.tenant.businessType,
        actions: onlyActions || "all",
        includeWeekly: parsed.data.includeWeekly || parsed.data.runAll,
      }),
      status: "completed",
      result: JSON.stringify(result),
    },
  }).catch(() => {})

  // Convenience: also expose the daily + weekly results separately
  const dailyResults = result.daily
  const weeklyResults = result.weekly

  const ok = [...dailyResults, ...weeklyResults].filter((r) => r.status === "ok").length
  const skipped = [...dailyResults, ...weeklyResults].filter((r) => r.status === "skipped").length
  const failed = [...dailyResults, ...weeklyResults].filter((r) => r.status === "failed").length

  return json({
    industry: result.industry,
    ranAt: result.ranAt,
    summary: { ok, skipped, failed },
    daily: dailyResults,
    weekly: weeklyResults,
  })
}

// ─── Convenience: trigger daily/weekly separately ─────────────────────────
// Sub-routes for clarity. The dashboard may call these directly without
// constructing the full body.
export async function PUT(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const url = new URL(req.url)
  const scope = url.searchParams.get("scope") || "daily"

  let results
  try {
    if (scope === "weekly") {
      results = await runIndustryWeeklyActions(ctx.tenant.id)
    } else {
      results = await runIndustryDailyActions(ctx.tenant.id)
    }
  } catch (e: any) {
    return errorResponse(e?.message || "Industry actions failed", 500)
  }

  return json({ scope, results })
}
