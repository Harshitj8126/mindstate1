import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getFaculty, updateFaculty, deactivateFaculty, listClassLogs } from "@/lib/coaching-erp/faculty-service"

// ─── GET /api/v1/coaching/faculties/[id] ───────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const faculty = await getFaculty(ctx.tenant.id, id)
  if (!faculty) return errorResponse("Faculty not found", 404)
  return json({ faculty })
}

// ─── PATCH /api/v1/coaching/faculties/[id] ─────────────────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const faculty = await updateFaculty(ctx.tenant.id, id, {
      name: body.name,
      phone: body.phone,
      email: body.email,
      branchId: body.branchId,
      subjects: body.subjects,
      batches: body.batches,
      employmentType: body.employmentType,
      payoutType: body.payoutType,
      payoutAmount: body.payoutAmount,
      bankAccount: body.bankAccount,
      panNumber: body.panNumber,
      availability: body.availability,
      isActive: body.isActive,
    })
    return json({ faculty })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to update faculty", 422)
  }
}

// ─── DELETE /api/v1/coaching/faculties/[id] ───────────────────────────────
// Soft-delete (deactivate) — sets isActive=false + exitDate=now.
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  try {
    const faculty = await deactivateFaculty(ctx.tenant.id, id)
    return json({ faculty })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to deactivate faculty", 422)
  }
}
