// POST /api/v1/coaching/ai-papers/[id]/approve — set status=approved + approvedBy
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { approveAiPaper } from "@/lib/coaching-erp/ai-paper-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const userId = body.userId || ctx.user.id
  try {
    const updated = await approveAiPaper(ctx.tenant.id, id, userId)
    return json(updated)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to approve AI paper", 422)
  }
}
