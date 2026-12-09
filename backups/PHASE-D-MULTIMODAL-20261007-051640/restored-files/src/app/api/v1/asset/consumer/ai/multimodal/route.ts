import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getConsumerAuth } from "@/lib/asset-consumer-ai-auth"
import { processConsumerMessage } from "@/lib/asset-consumer-ai"
import { validateImageFile, saveUploadedImage } from "@/lib/ai-vlm-service"
export const runtime = "nodejs"
export const maxDuration = 120

// ─── POST /api/v1/asset/consumer/ai/multimodal ─────────────────────────────
// ASSET Consumer AI with image input. Multipart/form-data. Firebase auth.
// Fields: image (File, required), message (string, optional), sessionId (string, optional), language (string, optional)
export async function POST(req: NextRequest) {
  const ctx = await getConsumerAuth(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const formData = await req.formData()
    const file = formData.get("image") as File | null
    const message = formData.get("message") as string || "What's in this image?"
    const sessionId = formData.get("sessionId") as string || undefined
    const language = formData.get("language") as string || undefined

    if (!file || !(file instanceof File)) {
      return errorResponse("Image file is required", 422)
    }
    const validation = validateImageFile(file)
    if (!validation.ok) return errorResponse(validation.error!, 422)

    const imageUrl = await saveUploadedImage(`consumer-${ctx.consumer.id}`, file)

    const result = await processConsumerMessage({
      consumerId: ctx.consumer.id,
      message,
      imageUrl,
      sessionId,
      language,
    })
    return json(result)
  } catch (err: any) {
    console.error("[asset/consumer/ai/multimodal] Failed:", err?.message || err)
    return errorResponse(err?.message || "Multimodal processing failed", 500)
  }
}
