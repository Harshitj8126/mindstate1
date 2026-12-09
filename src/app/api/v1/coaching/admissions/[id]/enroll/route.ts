import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { enrollAdmission } from "@/lib/coaching-erp/admission-service"

// ─── POST /api/v1/coaching/admissions/[id]/enroll ──────────────────────────
// Convert admission → student + first fee record + scholarship.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  try {
    const result = await enrollAdmission(ctx.tenant.id, id)
    return json(result, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to enroll admission", 422)
  }
}
