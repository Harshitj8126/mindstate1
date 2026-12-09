import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getAdminUsageOverview } from "@/lib/usage-service-v2"
import { getTrialInfo } from "@/lib/trial-service"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/admin/overview
// Owner-only. Returns the unified admin console overview:
//   - tenant + plan info + trial state
//   - all four Phase 9 metrics with used/limit/remaining/percent
//   - active overrides + recent add-on purchases (audit trail)
//   - warnings (≥80%) + hard limits (≥100%)
//
// This is the data the admin tab's "Plans & Usage" sub-tab renders.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can view the admin console", 403)
  }
  const [usage, trial] = await Promise.all([
    getAdminUsageOverview(ctx.tenant.id),
    getTrialInfo(ctx.tenant.id),
  ])
  return json({
    tenant: {
      id: ctx.tenant.id,
      name: ctx.tenant.name,
      businessType: ctx.tenant.businessType,
      planTier: ctx.tenant.planTier,
      status: ctx.tenant.status,
    },
    usage,
    trial,
  })
}
