import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { checkStatus as bajajCheckStatus } from "@/lib/elec-erp/bajaj-emi-service"
import { checkStatus as hdfcCheckStatus } from "@/lib/elec-erp/hdfc-emi-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/emi-applications/[id]/check-status ─────────────
// Dispatches based on the application's partnerCode.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const application = await db.elecEmiApplication.findFirst({
      where: { id, tenantId: ctx.tenant.id },
      include: { partner: { select: { partnerCode: true } } },
    })
    if (!application) return errorResponse("EMI application not found", 404)
    if (!application.partner) return errorResponse("Partner not configured for application", 422)

    const partnerCode = application.partner.partnerCode
    const result =
      partnerCode === "BAJAJ"
        ? await bajajCheckStatus(ctx.tenant.id, id)
        : partnerCode === "HDFC"
        ? await hdfcCheckStatus(ctx.tenant.id, id)
        : (() => { throw new Error(`Unsupported partner code: ${partnerCode}`) })()

    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to check EMI application status", 422)
  }
}
