// ─── /api/v1/ai-agent/config ────────────────────────────────────────────────
// GET    — return the tenant's AIAgentConfig (creates default if none)
// PATCH  — update the tenant's AIAgentConfig (persona, activation mode,
//          response delay, cooldown, engagement rules, isActive)
// POST   — same as PATCH (alternative verb for clients that can't PATCH)
//
// All responses are tenant-isolated via getAuthContext.

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getOrCreateConfig, updateConfig, type ActivationMode, type EngagementRules } from "@/lib/ai-agent-service"
import { z } from "zod"

export const runtime = "nodejs"

const updateSchema = z.object({
  agentName: z.string().min(1).max(100).optional(),
  agentRole: z.string().max(500).nullable().optional(),
  agentRules: z.array(z.string()).nullable().optional(),
  activationMode: z.enum(["on_by_default", "off_by_default"]).optional(),
  responseDelaySec: z.number().int().min(0).max(300).optional(),
  cooldownSec: z.number().int().min(0).max(86400).optional(),
  engagementRules: z
    .object({
      ignorePatterns: z.array(z.string()).optional(),
      onlyEngageWith: z.array(z.string()).optional(),
    })
    .nullable()
    .optional(),
  isActive: z.boolean().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const config = await getOrCreateConfig(ctx.tenant.id)
    return json({ config })
  } catch (e: any) {
    return errorResponse(`Failed to load AI agent config: ${e?.message || e}`, 500)
  }
}

export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const data: Parameters<typeof updateConfig>[1] = {}
    if (parsed.data.agentName !== undefined) data.agentName = parsed.data.agentName
    if (parsed.data.agentRole !== undefined) data.agentRole = parsed.data.agentRole
    if (parsed.data.agentRules !== undefined) data.agentRules = parsed.data.agentRules
    if (parsed.data.activationMode !== undefined) data.activationMode = parsed.data.activationMode as ActivationMode
    if (parsed.data.responseDelaySec !== undefined) data.responseDelaySec = parsed.data.responseDelaySec
    if (parsed.data.cooldownSec !== undefined) data.cooldownSec = parsed.data.cooldownSec
    if (parsed.data.engagementRules !== undefined) {
      data.engagementRules = parsed.data.engagementRules as EngagementRules | null
    }
    if (parsed.data.isActive !== undefined) data.isActive = parsed.data.isActive
    const config = await updateConfig(ctx.tenant.id, data)
    return json({ config })
  } catch (e: any) {
    return errorResponse(`Failed to update AI agent config: ${e?.message || e}`, 500)
  }
}

// POST is an alias for PATCH (some clients can't PATCH).
export async function POST(req: NextRequest) {
  return PATCH(req)
}
