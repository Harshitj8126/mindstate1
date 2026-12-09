import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { rejectProposal } from "@/lib/approval-workflow"

export const runtime = "nodejs"

// POST /api/v1/r5/proposals/[id]/reject
//
// Closed-loop fix: previously this route called `rejectActionProposal` from
// `ai-employee-proactive-service.ts` which, for non-proactive R5 proposals,
// only marked the proposal as "rejected" — it NEVER called
// `trackProposalOutcome` (so the learning service had no record of the
// rejection → computeR5Preferences couldn't compute the rejection rate →
// shouldSuppressOpportunity never suppressed the type).
//
// Now we call `rejectProposal` from `approval-workflow.ts` which:
//   1. Marks the proposal as "rejected" + sets the rejection reason.
//   2. Cancels any linked broadcast (if actionData.broadcastId exists).
//   3. Calls `trackProposalOutcome(tenantId, proposalId, "rejected")` for
//      R5 proposals (roleId === "R5") — records the outcome in AiActionLog
//      so the learning service can compute rejection rates + suppress
//      low-approval types after 5+ rejections.

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const body = await req.json().catch(() => ({}))
    const reason = body.reason || "Rejected by owner"
    const proposal = await rejectProposal(params.id, reason, ctx.userId || "dashboard")
    return NextResponse.json({
      ok: true,
      proposalId: proposal.id,
      status: proposal.status,
      result: proposal.result,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
