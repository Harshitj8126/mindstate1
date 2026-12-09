import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { approveProposal } from "@/lib/approval-workflow"

export const runtime = "nodejs"

// POST /api/v1/r6/proposals/[id]/approve
//
// Calls approveProposal from approval-workflow.ts which:
//   1. Marks the proposal as "approved" + sets approvedBy + approvedAt
//   2. Calls routeExecution which dispatches to the R6 executor
//      (executeR6DailyReportProposal for "report" type, executeR6ReminderProposal
//      for "reminder" type)
//   3. Calls trackProposalOutcome(tenantId, proposalId, "approved") for R6
//      proposals (roleId === "R6") — records the outcome in AiActionLog
//   4. Marks the proposal as "executed" + sets executedAt + result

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
