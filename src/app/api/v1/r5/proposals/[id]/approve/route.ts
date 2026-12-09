import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { approveProposal } from "@/lib/approval-workflow"

export const runtime = "nodejs"

// POST /api/v1/r5/proposals/[id]/approve
//
// Closed-loop fix: previously this route called `approveActionProposal` from
// `ai-employee-proactive-service.ts` which, for non-proactive R5 proposals,
// only marked the proposal as "executed" with a note — it NEVER called
// `routeExecution` (so the broadcast/campaign/asset-promotion was never sent)
// AND never called `trackProposalOutcome` (so the learning service had no
// record of the approval).
//
// Now we call `approveProposal` from `approval-workflow.ts` which:
//   1. Marks the proposal as "approved" + sets approvedBy + approvedAt.
//   2. Calls `routeExecution` which dispatches to the correct R5 executor
//      (executeR5BroadcastProposal / executeR5CampaignProposal /
//      executeR5AssetPromotionProposal / executeR5CampaignPauseProposal).
//   3. Calls `trackProposalOutcome(tenantId, proposalId, "approved")` for
//      R5 proposals (roleId === "R5") — records the outcome in AiActionLog
//      so the learning service can compute approval rates.
//   4. Marks the proposal as "executed" + sets executedAt + result.

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const proposal = await approveProposal(params.id, ctx.userId || "dashboard")
    return NextResponse.json({
      ok: true,
      proposalId: proposal.id,
      status: proposal.status,
      result: proposal.result,
      executedAt: proposal.executedAt,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
