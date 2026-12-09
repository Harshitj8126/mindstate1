import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { generateAiValuation } from "@/lib/real-estate-ai"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 60

// POST /api/v1/crm/ai/valuation
// Body: { propertyId: string }
// Returns: { propertyId, suggestedPrice, confidence, factors, reasoning }
const valuationSchema = z.object({
  propertyId: z.string().min(1),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") {
    return errorResponse("AI valuation is only available for Real Estate businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = valuationSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await generateAiValuation(ctx.tenant.id, parsed.data.propertyId)
  return json(result)
}
