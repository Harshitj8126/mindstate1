import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { parseCommand, executeCommand, logCommand, type CommandContext } from "@/lib/owner-command-parser"
import { z } from "zod"

// ─── GET /api/v1/ops/commands?limit=50 ───────────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const limit = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 50)))
  const commands = await db.ownerCommand.findMany({
    where: { tenantId: ctx.tenant.id },
    orderBy: { createdAt: "desc" },
    take: limit,
  })
  return json({ commands, total: commands.length })
}

// ─── POST /api/v1/ops/commands ───────────────────────────────────────────────
// Body: { command: "send today's special to all", execute?: boolean }
// 1. Parses the NL command via owner-command-parser (heuristic + LLM fallback)
// 2. If execute=true, routes to the right executor (broadcast, reminder, insight, etc.)
// 3. Persists as OwnerCommand with the parsed intent/params + result
const postSchema = z.object({
  command: z.string().min(1).max(500),
  execute: z.boolean().default(true),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const raw = parsed.data.command.trim()
  const parsedCmd = await parseCommand(raw)

  let status: "parsed" | "executing" | "completed" | "failed" = "parsed"
  let result: { summary: string; data?: Record<string, any> } | null = null

  if (parsed.data.execute && parsedCmd.intent !== "unknown") {
    status = "executing"
    try {
      const commandCtx: CommandContext = {
        tenantId: ctx.tenant.id,
        businessName: ctx.tenant.name,
        businessType: ctx.tenant.businessType,
        city: ctx.tenant.city,
        userId: ctx.user.id,
      }
      result = await executeCommand(commandCtx, parsedCmd)
      status = "completed"
    } catch (e: any) {
      result = { summary: `Execution failed: ${e?.message || String(e)}` }
      status = "failed"
    }
  } else if (parsedCmd.intent === "unknown") {
    result = {
      summary: `I couldn't understand that command. Try: "send today's special to all", "remind at-risk customers", "generate daily report", "reorder Basmati rice", or "show customers who haven't visited in 30 days".`,
    }
    status = "failed"
  }

  await logCommand(ctx.tenant.id, raw, parsedCmd, result, status)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: {
      action: "owner_command",
      intent: parsedCmd.intent,
      confidence: parsedCmd.confidence,
      parserSource: parsedCmd.parserSource,
      status,
    },
  }).catch(() => {})

  return json({
    intent: parsedCmd.intent,
    params: parsedCmd.params,
    confidence: parsedCmd.confidence,
    parserSource: parsedCmd.parserSource,
    status,
    result: result?.summary ?? null,
    data: result?.data ?? null,
  }, 201)
}
