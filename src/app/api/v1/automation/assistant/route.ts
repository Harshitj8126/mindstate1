import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { buildRuleFromText } from "@/lib/rule-assistant-service"

// ════════════════════════════════════════════════════════════════════════════
// PHASE 3 — RULE-BUILDING ASSISTANT API
// POST /api/v1/automation/assistant
// Body: { text: string, conversationHistory?: Array<{ role, content }> }
//
// Calls the LLM-powered rule-building assistant. Returns:
//   - { needsMoreInfo: true, question: string } — when the LLM needs more info
//   - { needsMoreInfo: false, rule: {...} } — when the rule was created
//   - { error: string } — when the LLM call or persistence failed
//
// The conversationHistory is for multi-turn refinement: if the LLM asked a
// question (needsMoreInfo), the user's answer + the LLM's question should be
// sent as conversationHistory on the next request so the LLM has context.
// ════════════════════════════════════════════════════════════════════════════

const assistantSchema = z.object({
  text: z.string().min(1).max(2000),
  conversationHistory: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().min(1).max(2000),
      }),
    )
    .max(20)
    .optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = assistantSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const { text, conversationHistory } = parsed.data

  try {
    const result = await buildRuleFromText(ctx.tenant.id, text, conversationHistory)
    return json(result, result.needsMoreInfo ? 200 : 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Rule assistant failed", 500)
  }
}
