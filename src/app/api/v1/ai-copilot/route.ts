import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { processOwnerCommand } from "@/lib/ai-agent"
// Phase E2 — the new Plan→Act→Verify agent loop. The API route tries the new
// loop first; if it fails (e.g. LLM unavailable), falls back to the legacy
// single-pass processOwnerCommand (which doesn't need the LLM for direct_db
// queries like sales_query, customer_query, inventory_query).
import { runAgentLoop } from "@/lib/copilot/agent-loop"
export const runtime = "nodejs"
export const maxDuration = 60  // LLM + tool execution can take 10-30s

const commandSchema = z.object({
  command: z.string().min(1, "command is required").max(2000, "command too long (max 2000 chars)"),
  imageUrl: z.string().optional(),  // Phase D — image URL for multimodal input
  sessionId: z.string().optional(),
  modality: z.enum(["text", "voice", "image"]).optional(),  // Phase D: added "image"
  workspaceContext: z.object({
    workspace: z.string().optional(),
    vertical: z.string().optional(),
    module: z.string().optional(),
    recordId: z.string().optional(),
    recordType: z.string().optional(),
  }).optional(),
})

// ─── POST /api/v1/ai-copilot ────────────────────────────────────────────────
// Send a natural-language command to the AI Copilot orchestrator.
// Phase E2: tries the new Plan→Act→Verify agent loop first; falls back to
// the legacy single-pass orchestrator if the new loop fails.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = commandSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  }
  const userRole = (ctx.user as any)?.role || "owner"
  try {
    // ─── Phase E2: Try the new Plan→Act→Verify agent loop first ──────────
    try {
      const result = await runAgentLoop({
        tenantId: ctx.tenant.id,
        userId: ctx.user.id,
        userRole,
        command: parsed.data.command,
        imageUrl: parsed.data.imageUrl,
        sessionId: parsed.data.sessionId,
        modality: parsed.data.modality,
        workspaceContext: parsed.data.workspaceContext,
      })
      return json(result)
    } catch (newLoopErr: any) {
      // New loop failed — fall back to the legacy single-pass orchestrator.
      // This preserves the existing behavior for direct_db queries (sales,
      // customers, inventory) that don't need the LLM.
      console.warn("[ai-copilot] New agent loop failed, falling back to legacy:", newLoopErr?.message)
    }

    // ─── Legacy fallback ────────────────────────────────────────────────
    const result = await processOwnerCommand({
      tenantId: ctx.tenant.id,
      userId: ctx.user.id,
      command: parsed.data.command,
      imageUrl: parsed.data.imageUrl,  // Phase D
      sessionId: parsed.data.sessionId,
      modality: parsed.data.modality,
    })
    return json(result)
  } catch (err: any) {
    console.error("[ai-copilot] Both loops failed:", err?.message || err)
    return errorResponse(`AI Copilot failed: ${err?.message || "Unknown error"}`, 500)
  }
}
