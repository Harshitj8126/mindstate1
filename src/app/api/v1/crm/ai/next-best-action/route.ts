import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { generateNextBestAction } from "@/lib/real-estate-ai"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 60

// POST /api/v1/crm/ai/next-best-action
// Body: { leadId: string }
// Returns: { leadId, action, score, reasoning, contextData }
const nbaSchema = z.object({
  leadId: z.string().min(1),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") {
    return errorResponse("AI Next-Best-Action is only available for Real Estate businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = nbaSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await generateNextBestAction(ctx.tenant.id, parsed.data.leadId)
  return json(result)
}
