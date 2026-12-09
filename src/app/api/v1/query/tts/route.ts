import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { synthesizeSpeech } from "@/lib/tts-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

const ttsSchema = z.object({
  text: z.string().min(1).max(3000),
  language: z.string().optional().default("en"),
  speed: z.number().min(0.5).max(2.0).optional().default(1.0),
})

// ─── POST /api/v1/query/tts ─────────────────────────────────────────────────
// Generates a TTS audio from text. Returns base64-encoded MP3.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = ttsSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const { text, language, speed } = parsed.data
  const result = await synthesizeSpeech(text, language, speed)

  if (!result.audioBase64 || result.error) {
    return json({ error: result.error || "TTS failed" }, 500)
  }

  return json({
    audioBase64: result.audioBase64,
    mimeType: result.mimeType,
  })
}
