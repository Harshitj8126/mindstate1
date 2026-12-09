import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { rejectProposal } from "@/lib/approval-workflow"

export const runtime = "nodejs"

// POST /api/v1/r6/proposals/[id]/reject
//
// Calls rejectProposal from approval-workflow.ts which:
//   1. Marks the proposal as "rejected" + sets the rejection reason
//   2. Calls trackProposalOutcome(tenantId, proposalId, "rejected") for R6
//      proposals (roleId === "R6") — records the outcome in AiActionLog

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
