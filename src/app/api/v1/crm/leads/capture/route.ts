import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { captureLeadFromConversation } from "@/lib/crm-capture"

// This route connects the AI chatbot to the CRM.
// It analyzes conversations, auto-scores leads (0-100), and qualifies them at 55+.
// Called automatically after each conversation (via query route) or manually.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "real_estate") {
    return errorResponse("CRM is only available for Real Estate businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const { conversationId, autoCapture } = body as { conversationId?: string; autoCapture?: boolean }
  if (!conversationId) return errorResponse("conversationId required", 422)

  const result = await captureLeadFromConversation(
    ctx.tenant.id,
    conversationId,
    ctx.tenant.name,
    autoCapture || false
  )

  if (!result.lead) {
    return json({ lead: null, reason: result.reason || "No lead info found" })
  }

  return json(result, result.captured ? 201 : 200)
}
