import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listAdmissions, createAdmission } from "@/lib/coaching-erp/admission-service"

// ─── GET /api/v1/coaching/admissions ───────────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const status = req.nextUrl.searchParams.get("status") || undefined
  const branchId = req.nextUrl.searchParams.get("branchId") || undefined
  const batchId = req.nextUrl.searchParams.get("batchId") || undefined
  const leadId = req.nextUrl.searchParams.get("leadId") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? Number(req.nextUrl.searchParams.get("limit")) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? Number(req.nextUrl.searchParams.get("offset")) : 0
  const result = await listAdmissions(ctx.tenant.id, { status, branchId, batchId, leadId, limit, offset })
  return json(result)
}

// ─── POST /api/v1/coaching/admissions ──────────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const body = await req.json().catch(() => ({}))
  try {
    const admission = await createAdmission(ctx.tenant.id, {
      leadId: body.leadId,
      branchId: body.branchId,
      batchId: body.batchId,
      proposedStartDate: body.proposedStartDate,
      feeQuoted: body.feeQuoted,
      scholarshipPercent: body.scholarshipPercent,
      finalFee: body.finalFee,
      documentsJson: body.documentsJson,
    })
    return json({ admission }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to create admission", 422)
  }
}
