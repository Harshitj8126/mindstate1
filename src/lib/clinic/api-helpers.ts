// Clinic API helpers — gate on Tenant.subType === "clinic" | "small_hospital".

import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { isVerticalMatch } from "@/lib/plans"

/**
 * Get auth context + verify the tenant is a clinic/diagnostics tenant.
 * Returns 403 if not a clinic or health_diagnostics vertical.
 */
export async function getClinicAuth(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) {
    return { error: errorResponse("Not authenticated", 401), ctx: null }
  }
  const isHealth = isVerticalMatch(ctx.tenant.businessType, "health_diagnostics")
  const tenantSubType = (ctx.tenant as any)?.subType
  const isClinicSub =
    ctx.tenant.businessType === "medical_store" &&
    (tenantSubType === "clinic" || tenantSubType === "small_hospital")
  if (!isHealth && !isClinicSub) {
    return { error: errorResponse("This feature is only available for clinic/diagnostics/small_hospital tenants", 403), ctx: null }
  }
  return { error: null, ctx }
}
