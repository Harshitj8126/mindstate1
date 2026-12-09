import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getBranch, updateBranch, suspendBranch } from "@/lib/coaching-erp/branch-service"

// ─── GET /api/v1/coaching/branches/[id] ───────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const branch = await getBranch(ctx.tenant.id, id)
  if (!branch) return errorResponse("Branch not found", 404)
  return json({ branch })
}

// ─── PATCH /api/v1/coaching/branches/[id] ─────────────────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const branch = await updateBranch(ctx.tenant.id, id, body)
    return json({ branch })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to update branch", 422)
  }
}

// ─── DELETE /api/v1/coaching/branches/[id] ────────────────────────────────
// DELETE = suspend
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  try {
    const branch = await suspendBranch(ctx.tenant.id, id)
    return json({ branch })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to suspend branch", 422)
  }
}
