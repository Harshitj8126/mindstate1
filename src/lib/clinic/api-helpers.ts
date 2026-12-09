// Clinic API helpers — gate on Tenant.subType === "clinic" | "small_hospital".

import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"

/**
 * Get auth context + verify the tenant is a clinic (subType in clinic|small_hospital).
 * Returns 403 if not a clinic.
 */
export async function getClinicAuth(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) {
    return { error: errorResponse("Not authenticated", 401), ctx: null }
  }
  if (ctx.tenant.businessType !== "medical_store" ||
      (ctx.tenant.subType !== "clinic" && ctx.tenant.subType !== "small_hospital")) {
    return { error: errorResponse("This feature is only available for clinic/small_hospital tenants", 403), ctx: null }
  }
  return { error: null, ctx }
}
