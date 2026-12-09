import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { matchLeadToProperties } from "@/lib/real-estate-ai"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 60

// POST /api/v1/crm/ai/match
// Body: { leadId: string; topN?: number }
// Returns: { leadId, matches: [{ propertyId, score, reasoning }] }
const matchSchema = z.object({
  leadId: z.string().min(1),
  topN: z.number().int().min(1).max(20).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") {
    return errorResponse("AI match is only available for Real Estate businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = matchSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await matchLeadToProperties(
    ctx.tenant.id,
    parsed.data.leadId,
    parsed.data.topN ?? 5
  )
  return json(result)
}
