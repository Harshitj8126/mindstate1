import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { rejectLeave } from "@/lib/coaching-erp/leave-service"

// ─── POST /api/v1/coaching/leaves/[id]/reject ──────────────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  try {
    const leave = await rejectLeave(ctx.tenant.id, id, ctx.user.id)
    return json({ leave })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to reject leave", 422)
  }
}
