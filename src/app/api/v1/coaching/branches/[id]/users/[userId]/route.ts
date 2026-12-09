import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { removeBranchUser } from "@/lib/coaching-erp/branch-service"

// ─── DELETE /api/v1/coaching/branches/[id]/users/[userId] ────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string; userId: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id, userId } = await params
  try {
    const result = await removeBranchUser(ctx.tenant.id, id, userId)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to remove branch user", 422)
  }
}
