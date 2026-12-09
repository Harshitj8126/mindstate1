import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { transcribeAudio } from "@/lib/elec-erp/voice-bill-service"
export const runtime = "nodejs"

const schema = z.object({
  audioUrl: z.string().min(1, "audioUrl is required"),
})

// ─── POST /api/v1/electronics/voice-bill/transcribe ─────────────────────────────
// Step 1 of the voice bill pipeline — Z.AI ASR transcription of the audio URL.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await transcribeAudio(ctx.tenant.id, parsed.data.audioUrl)
    return json({ result }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to transcribe audio", 422)
  }
}
