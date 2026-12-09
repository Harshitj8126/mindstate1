import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { processAgentMessage } from "@/lib/ai-agent-loop"
import { validateImageFile, saveUploadedImage } from "@/lib/ai-vlm-service"
export const runtime = "nodejs"
export const maxDuration = 120

// ─── POST /api/v1/query/multimodal ─────────────────────────────────────────
// Customer-facing agent with image input. Multipart/form-data.
// Fields: image (File, required), message (string, optional), conversationId (string, optional)
export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData()
    const file = formData.get("image") || formData.get("file") as File | null
    const message = formData.get("message") as string || "What's in this image?"
    const conversationId = formData.get("conversationId") as string || undefined

    if (!file || !(file instanceof File)) {
      return errorResponse("Image file is required", 422)
    }
    const validation = validateImageFile(file)
    if (!validation.ok) return errorResponse(validation.error!, 422)

    // Save image + get URL
    // Extract tenantId from conversationId (conversation.tenantId) or use a default
    let tenantId = "anonymous"
    if (conversationId) {
      const { db } = await import("@/lib/db")
      const conv = await db.conversation.findUnique({ where: { id: conversationId }, select: { tenantId: true } })
      if (conv) tenantId = conv.tenantId
    }
    const imageUrl = await saveUploadedImage(tenantId, file)

    // Call the agent with image support
    const result = await processAgentMessage({
      tenantId,
      message,
      imageUrl,
      conversationId,
    })
    return json(result)
  } catch (err: any) {
    console.error("[multimodal] Failed:", err?.message || err)
    return errorResponse(err?.message || "Multimodal processing failed", 500)
  }
}
