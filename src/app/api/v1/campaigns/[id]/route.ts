import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  getCampaignSequenceDetail,
  getCampaignStats,
  updateCampaignSequence,
  deleteCampaignSequence,
  type CampaignStep,
} from "@/lib/campaign-engine"
import { z } from "zod"

// ─── GET /api/v1/campaigns/[id] ─────────────────────────────────────────────
// Returns campaign detail (with parsed steps) + stats (computed in engine).
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const campaign = await getCampaignSequenceDetail(ctx.tenant.id, id)
  if (!campaign) return errorResponse("Campaign not found", 404)

  const stats = await getCampaignStats(ctx.tenant.id, id)
  return json({ campaign, stats })
}

// ─── PATCH /api/v1/campaigns/[id] ────────────────────────────────────────────
// Update name/description/status/steps. Steps can only be modified while
// the campaign is in draft/paused state (enforced by the engine).
const stepSchema = z.object({
  stepNumber: z.number().int().min(1),
  delayHours: z.number().min(0),
  messageTemplate: z.string().min(1).max(2000),
  channel: z.enum(["whatsapp", "sms", "widget"]).default("whatsapp"),
  condition: z.enum(["previous_read", "previous_replied"]).optional(),
})

const patchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(500).nullable().optional(),
  status: z.enum(["draft", "active", "paused", "completed", "archived"]).optional(),
  steps: z.array(stepSchema).min(1).max(20).optional(),
})

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    const updated = await updateCampaignSequence(ctx.tenant.id, id, {
      name: parsed.data.name,
      description: parsed.data.description === null ? null : parsed.data.description,
      status: parsed.data.status,
      steps: parsed.data.steps as CampaignStep[] | undefined,
    })
    return json({ campaign: updated })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to update campaign", 500)
  }
}

// ─── DELETE /api/v1/campaigns/[id] ───────────────────────────────────────────
// Deletes the campaign + all its enrollments (cascade).
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  try {
    await deleteCampaignSequence(ctx.tenant.id, id)
    return json({ success: true })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to delete campaign", 500)
  }
}
