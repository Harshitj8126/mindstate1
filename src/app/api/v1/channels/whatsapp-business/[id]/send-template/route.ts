import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { sendBusinessTemplateMessage } from "@/lib/whatsapp-business-service"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/channels/whatsapp-business/[id]/send-template
// Owner-only. Sends a pre-approved template message (required for
// business-initiated conversations outside the 24-hour customer service
// window).
const bodySchema = z.object({
  to: z.string().min(8, "Recipient phone is required"),
  templateName: z.string().min(1, "templateName is required"),
  languageCode: z.string().min(2).default("en"),
  components: z.array(z.any()).optional(),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can send WhatsApp Business templates", 403)
  }
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const result = await sendBusinessTemplateMessage(
    ctx.tenant.id,
    id,
    parsed.data.to,
    parsed.data.templateName,
    parsed.data.languageCode,
    parsed.data.components,
  )
  if (!result.success) {
    return errorResponse(result.error || "Failed to send template", 400)
  }
  return json({ success: true, messageId: result.messageId })
}
