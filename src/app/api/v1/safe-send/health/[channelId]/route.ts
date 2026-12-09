import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  getChannelHealth,
  clearRestriction,
  updateChannelHealthConfig,
} from "@/lib/safe-send-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/safe-send/health/[channelId] ────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ channelId: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { channelId } = await params
  try {
    const health = await getChannelHealth(ctx.tenant.id, channelId)
    if (!health) return errorResponse("Channel health not found", 404)
    return json({ health })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to load channel health", 500)
  }
}

const postSchema = z.object({
  action: z.enum(["clear_restriction", "update_config"]).default("clear_restriction"),
  config: z
    .object({
      dailySendCap: z.number().int().min(1).max(10000).optional(),
      newContactCap: z.number().int().min(1).max(10000).optional(),
      newNumberDaysThreshold: z.number().int().min(1).max(365).optional(),
      newNumberDailyCap: z.number().int().min(1).max(10000).optional(),
      newNumberNewContactCap: z.number().int().min(1).max(10000).optional(),
    })
    .optional(),
})

// ─── POST /api/v1/safe-send/health/[channelId] ───────────────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ channelId: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { channelId } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    if (parsed.data.action === "clear_restriction") {
      const result = await clearRestriction(ctx.tenant.id, channelId)
      return json(result)
    }
    // update_config
    if (!parsed.data.config) return errorResponse("config required for update_config action", 422)
    const updated = await updateChannelHealthConfig(ctx.tenant.id, channelId, parsed.data.config)
    return json({ health: updated })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to update channel health", 500)
  }
}
