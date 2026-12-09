import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import {
  approveProposal,
  rejectProposal,
  executeProposal,
} from "@/lib/approval-workflow"
import { z } from "zod"

// ─── GET /api/v1/ops/approvals?status=pending ────────────────────────────────
// Lists AiActionProposals for the approvals queue.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const status = req.nextUrl.searchParams.get("status") || "pending"
  const proposalType = req.nextUrl.searchParams.get("proposalType") || undefined
  const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 50)))

  const where: any = { tenantId: ctx.tenant.id }
  if (status !== "all") where.status = status
  if (proposalType) where.proposalType = proposalType

  const proposals = await db.aiActionProposal.findMany({
    where,
    orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
    take: limit,
  })

  const counts = {
    pending: await db.aiActionProposal.count({ where: { tenantId: ctx.tenant.id, status: "pending" } }),
    approved: await db.aiActionProposal.count({ where: { tenantId: ctx.tenant.id, status: "approved" } }),
    rejected: await db.aiActionProposal.count({ where: { tenantId: ctx.tenant.id, status: "rejected" } }),
    executed: await db.aiActionProposal.count({ where: { tenantId: ctx.tenant.id, status: "executed" } }),
  }

  return json({ proposals, counts })
}

// ─── POST /api/v1/ops/approvals ──────────────────────────────────────────────
// Body: { proposalId, action: "approve"|"reject"|"execute", reason? }
// Routes to the approval-workflow module for the actual execution.
const actionSchema = z.object({
  proposalId: z.string().min(1),
  action: z.enum(["approve", "reject", "execute"]),
  reason: z.string().max(500).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  // Phase F1 gap-fix C8: only the owner can approve/reject/execute proposals
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can approve, reject, or execute AI Employee proposals", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = actionSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const { proposalId, action, reason } = parsed.data
  const proposal = await db.aiActionProposal.findFirst({
    where: { id: proposalId, tenantId: ctx.tenant.id },
  })
  if (!proposal) return errorResponse("Proposal not found", 404)

  try {
    if (action === "reject") {
      const updated = await rejectProposal(proposalId, reason || "Rejected by owner", ctx.user.id)
      await logEvent({
        tenantId: ctx.tenant.id,
        eventType: "session_started",
        properties: { action: "ai_proposal_rejected", proposalId, reason },
      }).catch(() => {})
      return json({ proposal: updated })
    }

    if (action === "approve") {
      const updated = await approveProposal(proposalId, ctx.user.id)
      await logEvent({
        tenantId: ctx.tenant.id,
        eventType: "session_started",
        properties: { action: "ai_proposal_approved", proposalId },
      }).catch(() => {})
      return json({ proposal: updated })
    }

    if (action === "execute") {
      const result = await executeProposal(proposalId, ctx.user.id)
      await logEvent({
        tenantId: ctx.tenant.id,
        eventType: "session_started",
        properties: { action: "ai_proposal_executed", proposalId, result: result.result },
      }).catch(() => {})
      return json({ proposal: result.proposal, result: result.result })
    }
  } catch (e: any) {
    return errorResponse(e?.message || "Action failed", 500)
  }

  return errorResponse("Unknown action", 400)
}
