import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { z } from "zod"
import {
  createDefaultSegments,
  recomputeSegments,
  getSegmentStats,
  triggerSegmentActions,
} from "@/lib/segmentation-engine"

// ─── GET /api/v1/segments/engine ────────────────────────────────────────────
// Returns the segment-engine state for the tenant: list of default segments
// (which exist vs missing), per-segment stats (count + LTV + churn), and
// totals. The dashboard's CustomerIntelligenceCard calls this to render the
// pie chart + alerts.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const [existingSegments, stats] = await Promise.all([
    db.segment.findMany({
      where: { tenantId: ctx.tenant.id },
      select: { id: true, name: true, isAuto: true, memberCount: true, color: true, criteria: true, updatedAt: true },
      orderBy: { createdAt: "asc" },
    }),
    getSegmentStats(ctx.tenant.id),
  ])

  // Determine which of the 7 default segments are missing.
  const defaultNames = [
    "VIP Customers",
    "Regular Customers",
    "New Customers",
    "At-Risk Customers",
    "Churned Customers",
    "Chronic Patients",
    "High-Value Customers",
  ]
  const existingNames = new Set(existingSegments.map((s) => s.name))
  const missingDefaults = defaultNames.filter((n) => !existingNames.has(n))

  return json({
    defaultsCreated: missingDefaults.length === 0,
    missingDefaults,
    segments: existingSegments,
    stats: stats.segments,
    totals: stats.totals,
  })
}

// ─── POST /api/v1/segments/engine ───────────────────────────────────────────
// Triggers one of three engine actions:
//   - create_defaults:  create the 7 default auto-segments (idempotent)
//   - recompute:        reconcile SegmentMembership for all auto-segments
//   - trigger_actions:  sweep at-risk/churned/VIP customers and create
//                       AiActionProposals (idempotent per 7d)
//
// Body:
//   { action: "create_defaults" | "recompute" | "trigger_actions",
//     force?: boolean  // for create_defaults: overwrite description+color
//   }
const schema = z.object({
  action: z.enum(["create_defaults", "recompute", "trigger_actions"]),
  force: z.boolean().optional().default(false),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  let result: any
  let actionLabel: string

  switch (parsed.data.action) {
    case "create_defaults": {
      actionLabel = "create_default_segments"
      try {
        result = await createDefaultSegments(ctx.tenant.id, { force: parsed.data.force })
      } catch (e: any) {
        return errorResponse(e?.message || "create_defaults failed", 500)
      }
      break
    }
    case "recompute": {
      actionLabel = "recompute_segments"
      try {
        result = await recomputeSegments(ctx.tenant.id)
      } catch (e: any) {
        return errorResponse(e?.message || "recompute failed", 500)
      }
      break
    }
    case "trigger_actions": {
      actionLabel = "trigger_segment_actions"
      try {
        result = await triggerSegmentActions(ctx.tenant.id)
      } catch (e: any) {
        return errorResponse(e?.message || "trigger_actions failed", 500)
      }
      break
    }
    default:
      return errorResponse("Unknown action", 422)
  }

  // Audit trail: OwnerCommand row
  await db.ownerCommand
    .create({
      data: {
        tenantId: ctx.tenant.id,
        rawCommand: `segment engine: ${parsed.data.action}`,
        parsedIntent: actionLabel,
        parsedParams: JSON.stringify({ action: parsed.data.action, force: parsed.data.force }),
        status: "completed",
        result: JSON.stringify(result),
      },
    })
    .catch(() => {})

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: { action: actionLabel, result },
  }).catch(() => {})

  return json({ action: parsed.data.action, result })
}
