import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getAdmission, advanceAdmissionStatus } from "@/lib/coaching-erp/admission-service"

// ─── GET /api/v1/coaching/admissions/[id] ──────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const admission = await getAdmission(ctx.tenant.id, id)
  if (!admission) return errorResponse("Admission not found", 404)
  return json({ admission })
}

// ─── PATCH /api/v1/coaching/admissions/[id] ────────────────────────────────
// Advance status + add documents.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const admission = await advanceAdmissionStatus(
      ctx.tenant.id,
      id,
      body.status,
      body.documentsJson,
    )
    return json({ admission })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to advance admission", 422)
  }
}
