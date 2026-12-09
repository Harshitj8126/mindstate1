import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listPropertyMatches, listValuations, listNextBestActions } from "@/lib/real-estate-ai"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/crm/ai/matches?leadId=<id>&type=match|valuation|nba
// Returns persisted AI outputs for the tenant (optionally filtered by leadId).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") {
    return errorResponse("AI matches are only available for Real Estate businesses", 403)
  }

  const leadId = req.nextUrl.searchParams.get("leadId") || undefined
  const propertyId = req.nextUrl.searchParams.get("propertyId") || undefined
  const type = (req.nextUrl.searchParams.get("type") || "match").toLowerCase()

  if (type === "valuation") {
    const valuations = await listValuations(ctx.tenant.id, propertyId)
    return json({ valuations, count: valuations.length })
  }
  if (type === "nba" || type === "next_best_action" || type === "next-best-action") {
    const actions = await listNextBestActions(ctx.tenant.id, leadId)
    return json({ actions, count: actions.length })
  }
  // default: property matches
  const matches = await listPropertyMatches(ctx.tenant.id, leadId)
  return json({ matches, count: matches.length })
}
