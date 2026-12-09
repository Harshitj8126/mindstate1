import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { rejectProposal } from "@/lib/self-learning-service"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/kb/self-learning/proposals/[id]/reject
//
// Rejects a pending self-learning proposal — marks it status="rejected"
// with reviewer info. Does NOT create a KnowledgeQA row. The proposal is
// preserved for audit.
//
// Returns { proposal } — the updated proposal with status="rejected".
//
// Errors:
//   - 404 if the proposal doesn't exist (or doesn't belong to this tenant)
//   - 400 if the proposal is already approved/rejected
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const proposal = await rejectProposal(ctx.tenant.id, id, ctx.user.id)
    return json({ proposal })
  } catch (e: any) {
    const msg = e?.message || "Failed to reject proposal"
    const status = /not found/i.test(msg) ? 404 : /already/i.test(msg) ? 400 : 400
    return errorResponse(msg, status)
  }
}
