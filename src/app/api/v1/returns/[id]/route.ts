// Return detail + merchant actions (approve/reject/partial/inspect)
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getReturn, approveReturn, rejectReturn, partialApproveReturn, inspectReturn } from "@/lib/returns-refunds-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const ret = await getReturn(ctx.tenant.id, id)
  if (!ret) return errorResponse("Return not found", 404)
  return json({ return: ret })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner" && ctx.user.role !== "admin") return errorResponse("Only owner or admin", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const action = body.action || "approve"
  try {
    if (action === "approve") {
      await approveReturn(ctx.tenant.id, id, { refundAmountPaise: body.refundAmountPaise || 0, notes: body.notes, actorUserId: ctx.user.id })
    } else if (action === "reject") {
      await rejectReturn(ctx.tenant.id, id, body.reason || "Rejected by merchant", ctx.user.id)
    } else if (action === "partial") {
      await partialApproveReturn(ctx.tenant.id, id, { approvedItems: body.approvedItems || [], rejectedItems: body.rejectedItems || [], refundAmountPaise: body.refundAmountPaise || 0, notes: body.notes || "", actorUserId: ctx.user.id })
    } else if (action === "inspect") {
      await inspectReturn(ctx.tenant.id, id, { inspectionStatus: body.inspectionStatus || "approved", inspectionNotes: body.inspectionNotes, refundAmountPaise: body.refundAmountPaise || 0, actorUserId: ctx.user.id })
    } else {
      return errorResponse("Unknown action", 400)
    }
    return json({ ok: true })
  } catch (e: any) { return errorResponse(e.message, 400) }
}
