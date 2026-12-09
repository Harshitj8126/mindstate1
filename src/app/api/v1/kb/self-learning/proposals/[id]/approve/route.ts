import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { approveProposal } from "@/lib/self-learning-service"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/kb/self-learning/proposals/[id]/approve
//
// Approves a pending self-learning proposal — creates a KnowledgeQA row
// with source="self_learning" and links it back to the proposal via
// approvedQAId. The owner is the ONLY one who can approve (requirement 4
// — never add silently).
//
// Returns { qa, proposal } — the new Q&A pair + the updated proposal.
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
    const result = await approveProposal(ctx.tenant.id, id, ctx.user.id)
    return json(result, 201)
  } catch (e: any) {
    const msg = e?.message || "Failed to approve proposal"
    const status = /not found/i.test(msg) ? 404 : /already/i.test(msg) ? 400 : 400
    return errorResponse(msg, status)
  }
}
