import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listBranchUsers, addBranchUser } from "@/lib/coaching-erp/branch-service"

// ─── GET /api/v1/coaching/branches/[id]/users ──────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const users = await listBranchUsers(ctx.tenant.id, id)
  return json({ users })
}

// ─── POST /api/v1/coaching/branches/[id]/users ──────────────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const branchUser = await addBranchUser(ctx.tenant.id, {
      branchId: id,
      userId: body.userId,
      role: body.role,
      canViewPnL: body.canViewPnL,
      canEditFees: body.canEditFees,
      canEditAttendance: body.canEditAttendance,
    })
    return json({ branchUser }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to add branch user", 422)
  }
}
