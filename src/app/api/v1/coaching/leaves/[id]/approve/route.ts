import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { approveLeave } from "@/lib/coaching-erp/leave-service"

// ─── POST /api/v1/coaching/leaves/[id]/approve ─────────────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const result = await approveLeave(ctx.tenant.id, id, ctx.user.id, body.substituteFacultyId || undefined)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to approve leave", 422)
  }
}
