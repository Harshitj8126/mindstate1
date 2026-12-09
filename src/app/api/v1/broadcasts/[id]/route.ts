import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  getBroadcastDetail,
  approveBroadcast,
  rejectBroadcast,
  executeBroadcast,
  updateBroadcast,
  deleteBroadcast,
  type AudienceType,
} from "@/lib/broadcast-service"
import { z } from "zod"

// ─── GET /api/v1/broadcasts/[id] ─────────────────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const broadcast = await getBroadcastDetail(ctx.tenant.id, id)
  if (!broadcast) return errorResponse("Broadcast not found", 404)

  return json({ broadcast })
}

// ─── PATCH /api/v1/broadcasts/[id] ────────────────────────────────────────────
// Action parameter in body controls what to do:
//   { action: "approve" }              → approve the broadcast
//   { action: "reject", reason }       → reject/cancel
//   { action: "execute" }              → send immediately
//   { action: "update", patch: {...} } → edit draft fields
const patchSchema = z.object({
  action: z.enum(["approve", "reject", "execute", "update", "schedule"]).default("update"),
  reason: z.string().optional(),
  scheduledAt: z.string().optional(),
  patch: z
    .object({
      name: z.string().optional(),
      message: z.string().optional(),
      status: z.string().optional(),
      audienceType: z.enum(["all", "segment", "individuals"]).optional(),
      audienceFilter: z.record(z.string(), z.any()).optional(),
    })
    .optional(),
})

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    if (parsed.data.action === "approve") {
      const result = await approveBroadcast(id, ctx.user.id, ctx.tenant.id)
      return json({ broadcast: result.broadcast, recipientCount: result.recipientCount })
    }
    if (parsed.data.action === "reject") {
      const result = await rejectBroadcast(id, ctx.user.id, ctx.tenant.id, parsed.data.reason)
      return json({ broadcast: result.broadcast })
    }
    if (parsed.data.action === "execute") {
      const result = await executeBroadcast(id)
      return json({ sent: result.sent, failed: result.failed, total: result.total })
    }
    if (parsed.data.action === "schedule") {
      if (!parsed.data.scheduledAt) return errorResponse("scheduledAt required for schedule action", 422)
      const updated = await updateBroadcast(ctx.tenant.id, id, {
        scheduledAt: new Date(parsed.data.scheduledAt),
        status: "approved",
      })
      return json({ broadcast: updated })
    }
    // Default: update
    if (!parsed.data.patch) return errorResponse("patch required for update action", 422)
    const updated = await updateBroadcast(ctx.tenant.id, id, {
      ...parsed.data.patch,
      audienceType: parsed.data.patch.audienceType as AudienceType | undefined,
    })
    return json({ broadcast: updated })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to patch broadcast", 500)
  }
}

// ─── DELETE /api/v1/broadcasts/[id] ──────────────────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  try {
    await deleteBroadcast(ctx.tenant.id, id)
    return json({ success: true })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to delete broadcast", 500)
  }
}
