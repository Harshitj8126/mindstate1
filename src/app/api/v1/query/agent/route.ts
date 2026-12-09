import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { processAgentMessage } from "@/lib/ai-agent-loop"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 60

const agentSchema = z.object({
  message: z.string().min(1).max(2000),
  sessionId: z.string().optional(),
  customerId: z.string().optional(),
  conversationId: z.string().optional(),
  conversationHistory: z.array(z.object({
    role: z.string(),
    content: z.string(),
  })).optional(),
  // Phase 5: pending action from the previous turn (if the user was asked
  // to confirm a mutation tool like create_order). The frontend passes this
  // back so the agent can execute it immediately if the user confirms.
  pendingAction: z.object({
    toolName: z.string(),
    args: z.record(z.string(), z.unknown()),
    description: z.string(),
  }).optional(),
})

// ─── POST /api/v1/query/agent ────────────────────────────────────────────────
// The unified AI agent endpoint — uses the cross-industry tool registry to
// let the chatbot take real transactional actions via natural language.
//
// Phase 5 upgrades:
//   - Native tool-calling (OpenAI-compatible tools parameter)
//   - Structural confirmation gate for mutation tools (create_order, etc.)
//   - Agent action logging to AgentAction table
//   - Retry on transient LLM errors (3 retries with exponential backoff)
//   - Longer conversation memory (12 messages, up from 6)
//
// Works for ALL 10 business types: restaurant, medical_store, retail,
// electronics, salon, real_estate, auto_service, travel, agency.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = agentSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const { message, sessionId, customerId, conversationId, conversationHistory, pendingAction } = parsed.data

  const result = await processAgentMessage({
    tenantId: ctx.tenant.id,
    message,
    sessionId,
    customerId,
    conversationId,
    conversationHistory,
    pendingAction,
  })

  return json({
    response: result.response,
    toolCallsMade: result.toolCallsMade,
    toolsUsed: result.toolsUsed,
    invoiceNumber: result.invoiceNumber,
    // Phase 5: return the pending action so the frontend can pass it back
    // on the next turn if the user confirms
    pendingAction: result.pendingAction,
    actionLogId: result.actionLogId,
    sessionId: sessionId || crypto.randomUUID(),
  })
}
