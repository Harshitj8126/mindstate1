// ─── /api/v1/internal-assistant ────────────────────────────────────────────
// POST — process a request to the internal "Ask AI" assistant.
//
// Body: { text: string, sessionId?: string }
// Returns: {
//   response: string,
//   intent: string,
//   needsMoreInfo: boolean,
//   params: object,
//   actionResult: any,
//   sessionId: string,
// }

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { processRequest } from "@/lib/internal-assistant-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 60 // LLM classification + action dispatch can take ~10-20s

const bodySchema = z.object({
  text: z.string().min(1).max(4000),
  sessionId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const result = await processRequest(ctx.tenant.id, ctx.user.id, parsed.data.text, parsed.data.sessionId)
    return json(result)
  } catch (e: any) {
    return errorResponse(`Internal assistant failed: ${e?.message || e}`, 500)
  }
}
