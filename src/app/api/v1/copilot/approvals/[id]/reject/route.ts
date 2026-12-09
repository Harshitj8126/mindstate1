import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// ─── POST /api/v1/copilot/approvals/[id]/reject ────────────────────────────
// Reject a pending Copilot plan (S4 confirmation step). The user clicked
// "Cancel" or "Edit". This marks the approval as "rejected" so the agent
// loop does NOT resume the plan. The user can issue a new command to
// re-plan.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any = {}
  try { body = await req.json() } catch { body = {} }
  try {
    const approval = await db.copilotPendingApproval.findUnique({ where: { id } })
    if (!approval) return errorResponse("Approval not found", 404)
    if (approval.tenantId !== ctx.tenant.id) return errorResponse("Not authorized", 403)
    if (approval.status !== "pending") return errorResponse(`Approval already ${approval.status}`, 422)

    const updated = await db.copilotPendingApproval.update({
      where: { id },
      data: {
        status: "rejected",
        decidedBy: ctx.user.id,
        decidedAt: new Date(),
      },
    })
    const { publishCopilotEvent } = await import("@/lib/copilot/copilot-realtime-client")
    void publishCopilotEvent(ctx.tenant.id, "copilot:approval:resolved", {
      approvalId: updated.id,
      status: "rejected",
      sessionId: updated.sessionId,
    })
    return json({
      approval: {
        id: updated.id,
        status: updated.status,
        decidedAt: updated.decidedAt,
      },
      message: body.reason ? `Plan rejected: ${body.reason}` : "Plan rejected.",
    })
  } catch (err: any) {
    return errorResponse(`Failed to reject: ${err?.message || "Unknown error"}`, 500)
  }
}
