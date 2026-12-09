import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { convertLead } from "@/lib/coaching-erp/lead-service"

// ─── POST /api/v1/coaching/leads/[id]/convert ───────────────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const result = await convertLead(ctx.tenant.id, id, {
      proposedStartDate: body.proposedStartDate,
      feeQuoted: body.feeQuoted,
      scholarshipPercent: body.scholarshipPercent,
      finalFee: body.finalFee,
      batchId: body.batchId,
    })
    return json(result, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to convert lead", 422)
  }
}
