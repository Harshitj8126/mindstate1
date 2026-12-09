import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getKBStats } from "@/lib/kb-service"
import { getProposalStats } from "@/lib/self-learning-service"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/kb/stats
//
// Returns high-level KB statistics for the tenant. Used by the dashboard
// to show "your KB has X Q&A pairs, Y documents, Z pending self-learning
// proposals".
//
// Returns:
//   - totalQAPairs, activeQAPairs, manualQAPairs, selfLearningQAPairs
//   - totalDocuments, totalChunks
//   - pendingProposals, approvedProposals, rejectedProposals
//   - lastSelfLearningRunAt (Date | null)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const [stats, proposalStats] = await Promise.all([
    getKBStats(ctx.tenant.id),
    getProposalStats(ctx.tenant.id),
  ])
  return json({
    ...stats,
    proposalStats,
  })
}
