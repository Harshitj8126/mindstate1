import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { draftFollowupMessage } from "@/lib/real-estate-ai"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 60

// POST /api/v1/crm/ai/followup-draft
// Body: { leadId: string; channel: "whatsapp" | "email" | "sms" }
// Returns: { channel, draft, suggestedSendTime, tone, subject? }
const followupSchema = z.object({
  leadId: z.string().min(1),
  channel: z.enum(["whatsapp", "email", "sms"]),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") {
    return errorResponse("AI follow-up draft is only available for Real Estate businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = followupSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await draftFollowupMessage(
    ctx.tenant.id,
    parsed.data.leadId,
    parsed.data.channel
  )
  return json(result)
}
