import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { processOwnerCommand } from "@/lib/ai-agent"
export const runtime = "nodejs"
export const maxDuration = 60  // LLM + tool execution can take 10-30s

const commandSchema = z.object({
  command: z.string().min(1, "command is required").max(2000, "command too long (max 2000 chars)"),
  sessionId: z.string().optional(),
  modality: z.enum(["text", "voice"]).optional(),
})

// ─── POST /api/v1/ai-copilot ────────────────────────────────────────────────
// Send a natural-language command to the AI Copilot orchestrator.
// Routes to one or more of: direct_db / internal_assistant / ai_employee / customer_agent.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = commandSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  }
  try {
    const result = await processOwnerCommand({
      tenantId: ctx.tenant.id,
      userId: ctx.user.id,
      command: parsed.data.command,
      sessionId: parsed.data.sessionId,
      modality: parsed.data.modality,
    })
    return json(result)
  } catch (err: any) {
    console.error("[ai-copilot] processOwnerCommand failed:", err?.message || err)
    return errorResponse(`AI Copilot failed: ${err?.message || "Unknown error"}`, 500)
  }
}
