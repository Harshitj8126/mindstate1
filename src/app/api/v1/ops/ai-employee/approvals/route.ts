import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/ops/ai-employee/approvals?status=pending&roleId=R5_operations_manager
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const status = req.nextUrl.searchParams.get("status") || "pending"
  const roleId = req.nextUrl.searchParams.get("roleId")
  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") || "50"), 200)

  const where: any = { tenantId: ctx.tenant.id, status }
  if (roleId) where.roleId = roleId

  const proposals = await db.aiActionProposal.findMany({
    where,
    orderBy: [
      { priority: "desc" },
      { createdAt: "desc" },
    ],
    take: limit,
  })

  return json({ proposals, count: proposals.length })
}

const actionSchema = z.object({
  proposalId: z.string(),
  action: z.enum(["approve", "reject"]),
  reason: z.string().optional(),
  modifications: z.any().optional(),
})

// POST /api/v1/ops/ai-employee/approvals — approve or reject a proposal
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = actionSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const { proposalId, action, reason, modifications } = parsed.data

  const proposal = await db.aiActionProposal.findFirst({
    where: { id: proposalId, tenantId: ctx.tenant.id, status: "pending" },
  })
  if (!proposal) return errorResponse("Proposal not found or already processed", 404)

  if (action === "approve") {
    const { approveProposal } = await import("@/lib/approval-workflow")
    if (modifications) {
      await db.aiActionProposal.update({
        where: { id: proposalId },
        data: { actionData: JSON.stringify(modifications) },
      })
    }
    const updated = await approveProposal(proposalId, ctx.user.id)

    // Log the approval + execution
    await db.aiActionLog.create({
      data: {
        tenantId: ctx.tenant.id,
        roleId: proposal.roleId,
        proposalId: proposal.id,
        actionType: `proposal_approved:${proposal.proposalType}`,
        behaviorMode: "responsive",
        authorityTier: "approval_gated",
        reasoningTrace: JSON.stringify({
          proposalType: proposal.proposalType,
          originalData: JSON.parse(proposal.actionData),
          approvedBy: ctx.user.id,
          ...(reason ? { approvalReason: reason } : {}),
          ...(modifications ? { modifications } : {}),
        }),
        result: updated.result || `Approved & executed: ${proposal.title}`,
        duration: 0,
      },
    }).catch(() => {})

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "ai_employee_proposal_approved",
      properties: {
        proposalId,
        proposalType: proposal.proposalType,
        roleId: proposal.roleId,
        approvedBy: ctx.user.id,
        status: updated.status,
      },
    }).catch(() => {})

    return json({ proposal: updated, message: updated.result || "Proposal approved and executed." })
  }

  if (action === "reject") {
    const { rejectProposal } = await import("@/lib/approval-workflow")
    const updated = await rejectProposal(proposalId, ctx.user.id, reason || "Rejected by owner")

    await db.aiActionLog.create({
      data: {
        tenantId: ctx.tenant.id,
        roleId: proposal.roleId,
        proposalId: proposal.id,
        actionType: `proposal_rejected:${proposal.proposalType}`,
        behaviorMode: "responsive",
        authorityTier: "approval_gated",
        reasoningTrace: JSON.stringify({
          proposalType: proposal.proposalType,
          rejectedBy: ctx.user.id,
          ...(reason ? { rejectionReason: reason } : {}),
        }),
        result: `Rejected: ${proposal.title}`,
        duration: 0,
      },
    }).catch(() => {})

    return json({ proposal: updated, message: "Proposal rejected." })
  }

  return errorResponse("Unknown action. Use 'approve' or 'reject'", 400)
}
