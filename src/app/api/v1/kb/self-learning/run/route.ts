import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { runSelfLearningPass } from "@/lib/self-learning-service"

export const runtime = "nodejs"
export const maxDuration = 120 // can take a while if the LLM is slow

// POST /api/v1/kb/self-learning/run
//
// Manually triggers a self-learning pass for the tenant. The scheduler also
// runs this weekly (Monday 2 AM via the seeded `self_learning_pass` job),
// but this endpoint is useful for testing + for the owner who wants to
// "scan conversations now" without waiting for Monday.
//
// Returns the pass result: { conversationsProcessed, conversationsSkipped,
// proposalsCreated, proposalsSkipped, errors, details[] }.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const result = await runSelfLearningPass(ctx.tenant.id)
    return json(result)
  } catch (e: any) {
    return errorResponse(e?.message || "Self-learning pass failed", 500)
  }
}
