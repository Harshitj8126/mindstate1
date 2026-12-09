import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { getConsumerAuth } from "@/lib/asset-consumer-ai-auth"
import { processConsumerMessage } from "@/lib/asset-consumer-ai"
export const runtime = "nodejs"
export const maxDuration = 60

const chatSchema = z.object({
  message: z.string().min(1, "message is required").max(2000, "message too long (max 2000 chars)"),
  imageUrl: z.string().optional(),  // Phase D — image URL for multimodal input
  sessionId: z.string().optional(),
  language: z.string().min(2).max(10).optional(),
})

// ─── POST /api/v1/asset/consumer/ai/chat ────────────────────────────────────
// Send a NL message to the ASSET consumer AI. Auth via Firebase ID token.
export async function POST(req: NextRequest) {
  const ctx = await getConsumerAuth(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = chatSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const result = await processConsumerMessage({
      consumerId: ctx.consumer.id,
      message: parsed.data.message,
      imageUrl: parsed.data.imageUrl,  // Phase D
      sessionId: parsed.data.sessionId,
      language: parsed.data.language,
    })
    return json(result)
  } catch (err: any) {
    console.error("[asset-consumer-ai/chat] processConsumerMessage failed:", err?.message || err)
    return errorResponse(`AI failed: ${err?.message || "Unknown error"}`, 500)
  }
}
