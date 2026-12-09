import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { parseVoiceBillCommand } from "@/lib/elec-erp/voice-bill-service"
export const runtime = "nodejs"

const schema = z.object({ text: z.string().min(1, "text is required") })

// ─── POST /api/v1/electronics/voice-bill/parse ────────────────────────────
// parseVoiceBillCommand (body: text) — Phase 1: text input only (Phase 2: ASR)
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const command = await parseVoiceBillCommand(ctx.tenant.id, parsed.data.text)
    return json({ command })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to parse voice bill command", 422)
  }
}
