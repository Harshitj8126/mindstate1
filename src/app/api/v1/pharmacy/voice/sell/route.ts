import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { processVoiceCommand, supportedCommands } from "@/lib/pharmacy-erp/voice-billing-service"
export const runtime = "nodejs"

const schema = z.object({
  audioBase64: z.string().optional(),
  transcription: z.string().optional(), // for testing — skip ASR
}).refine((d) => d.audioBase64 || d.transcription, "Either audioBase64 or transcription is required")

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const draft = await processVoiceCommand(ctx.tenant.id, parsed.data.audioBase64 || "", parsed.data.transcription)
    return json(draft, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to process voice command", 422)
  }
}

export async function GET() {
  return json({ commands: supportedCommands() })
}
