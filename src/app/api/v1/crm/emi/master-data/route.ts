import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  STAMP_DUTY_RATES,
  GST_RATES,
  PMAY_SCHEMES,
  PAYMENT_PLAN_TEMPLATES,
  RERA_PORTAL_LINKS,
  getStateList,
} from "@/lib/real-estate-emi"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/emi/master-data
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  return json({
    stampDutyRates: STAMP_DUTY_RATES,
    gstRates: GST_RATES,
    pmaySchemes: PMAY_SCHEMES,
    paymentPlanTemplates: PAYMENT_PLAN_TEMPLATES,
    reraPortalLinks: RERA_PORTAL_LINKS,
    stateList: getStateList(),
  })
}
