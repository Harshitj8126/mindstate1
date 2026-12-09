import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  getBroadcastV2,
  approveBroadcastV2,
  executeBroadcastV2,
  getBroadcastLog,
} from "@/lib/broadcast-service-v2"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 60

// ─── GET /api/v1/broadcasts/v2/[id] ──────────────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  // ?view=log returns the full per-recipient audit log; default returns the
  // broadcast row with its recipients.
  const view = req.nextUrl.searchParams.get("view")
  if (view === "log") {
    const log = await getBroadcastLog(ctx.tenant.id, id)
    if (!log) return errorResponse("Broadcast not found", 404)
    return json({ log })
  }
  const broadcast = await getBroadcastV2(ctx.tenant.id, id)
  if (!broadcast) return errorResponse("Broadcast not found", 404)
  return json({ broadcast })
}

const patchSchema = z.object({
  action: z.enum(["approve", "execute", "schedule"]).default("execute"),
  scheduledAt: z.string().optional(),
  simulateOnly: z.boolean().optional(),
  connectedChannelId: z.string().optional(),
})

// ─── PATCH /api/v1/broadcasts/v2/[id] ────────────────────────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    if (parsed.data.action === "approve") {
      const result = await approveBroadcastV2(ctx.tenant.id, id, ctx.user.id)
      return json({ broadcast: result.broadcast, recipientCount: result.recipientCount })
    }
    if (parsed.data.action === "schedule") {
      if (!parsed.data.scheduledAt) return errorResponse("scheduledAt required for schedule action", 422)
      // Schedule via update — set status=approved + scheduledAt so the
      // scheduler's broadcast_send picks it up.
      const { db } = await import("@/lib/db")
      const updated = await db.broadcast.update({
        where: { id },
        data: { status: "approved", scheduledAt: new Date(parsed.data.scheduledAt) },
      })
      return json({ broadcast: updated })
    }
    // Default: execute the broadcast immediately.
    const result = await executeBroadcastV2(ctx.tenant.id, id, {
      simulateOnly: parsed.data.simulateOnly,
      connectedChannelId: parsed.data.connectedChannelId,
    })
    return json({
      broadcastId: result.broadcastId,
      sent: result.sent,
      failed: result.failed,
      total: result.total,
      blocked: result.blocked,
      blockedReasons: result.blockedReasons,
      stopped: result.stopped,
    })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to patch broadcast", 500)
  }
}
