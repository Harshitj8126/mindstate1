import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getLeave } from "@/lib/coaching-erp/leave-service"

// ─── GET /api/v1/coaching/leaves/[id] ──────────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const leave = await getLeave(ctx.tenant.id, id)
  if (!leave) return errorResponse("Leave not found", 404)
  return json({ leave })
}
