import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { approveProposal } from "@/lib/approval-workflow"

export const runtime = "nodejs"

// POST /api/v1/r4/proposals/[id]/approve
//
// Calls `approveProposal` from `approval-workflow.ts` which:
//   1. Marks the proposal as "approved" + sets approvedBy + approvedAt.
//   2. Calls `routeExecution` which dispatches to the correct R4 executor
//      (Phase 1B will add executeR4ReorderProposal / executeR4GrnProposal).
//      Phase 1A: routeExecution returns "Execution handler for type 'reorder'
//      not implemented" — Phase 1B adds the actual PO/GRN execution.
//   3. Calls `trackProposalOutcome(tenantId, proposalId, "approved")` for
//      R4 proposals (roleId === "R4") — Phase 5 will implement the real
//      learning service. Phase 1A uses a stub (no-op).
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
