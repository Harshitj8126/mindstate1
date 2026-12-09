import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { getConsumerAuth } from "@/lib/asset-consumer-ai-auth"
import { recordConsumerFeedback } from "@/lib/asset-consumer-ai"
export const runtime = "nodejs"

const feedbackSchema = z.object({
  messageId: z.string().min(1),
  feedback: z.enum(["up", "down"]),
  note: z.string().max(500).optional(),
})

// ─── POST /api/v1/asset/consumer/ai/feedback ────────────────────────────────
// Record thumbs up/down on an AI message.
export async function POST(req: NextRequest) {
  const ctx = await getConsumerAuth(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = feedbackSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    await recordConsumerFeedback(ctx.consumer.id, parsed.data.messageId, parsed.data.feedback, parsed.data.note)
    return json({ ok: true })
  } catch (err: any) {
    const msg = err?.message || "Failed to record feedback"
    if (msg.includes("not found")) return errorResponse(msg, 404)
    return errorResponse(msg, 500)
  }
}
