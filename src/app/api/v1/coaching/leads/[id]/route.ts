import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getLead, updateLead, logFollowup } from "@/lib/coaching-erp/lead-service"

// ─── GET /api/v1/coaching/leads/[id] ────────────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const lead = await getLead(ctx.tenant.id, id)
  if (!lead) return errorResponse("Lead not found", 404)
  return json({ lead })
}

// ─── PATCH /api/v1/coaching/leads/[id] ──────────────────────────────────────
// Advance status + append followup note.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  // Special case: if `followupNote` is the only field, treat as logFollowup
  if (!body.status && body.note) {
    try {
      const lead = await logFollowup(ctx.tenant.id, id, {
        note: body.note,
        byUserId: body.byUserId || ctx.user.id,
        followupDate: body.followupDate,
      })
      return json({ lead })
    } catch (e: any) {
      return errorResponse(e.message || "Failed to log followup", 422)
    }
  }
  try {
    const lead = await updateLead(ctx.tenant.id, id, {
      status: body.status,
      followupDate: body.followupDate,
      followupNote: body.followupNote || body.note,
      byUserId: ctx.user.id,
    })
    return json({ lead })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to update lead", 422)
  }
}
