import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { RERA_PORTALS } from "@/lib/real-estate-rera"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/rera/portals — list of all state RERA portal deep-links
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  return json({ portals: RERA_PORTALS, count: Object.keys(RERA_PORTALS).length })
}
