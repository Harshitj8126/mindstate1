import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/emi-applications/[id] ──────────────────────────────
// Returns the application + partner + sale (if linked).
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const application = await db.elecEmiApplication.findFirst({
      where: { id, tenantId: ctx.tenant.id },
      include: {
        partner: true,
        sale: { select: { id: true, invoiceNumber: true, salePrice: true, saleDate: true } },
      },
    })
    if (!application) return errorResponse("EMI application not found", 404)
    // Mask partner secrets in the response.
    const safePartner = application.partner
      ? {
          id: application.partner.id,
          tenantId: application.partner.tenantId,
          partnerCode: application.partner.partnerCode,
          partnerName: application.partner.partnerName,
          partnerMerchantId: application.partner.partnerMerchantId,
          apiBaseUrl: application.partner.apiBaseUrl,
          apiCheckPreapprovedPath: application.partner.apiCheckPreapprovedPath,
          apiCreateLoanPath: application.partner.apiCreateLoanPath,
          apiStatusCheckPath: application.partner.apiStatusCheckPath,
          isActive: application.partner.isActive,
          defaultCommissionPct: application.partner.defaultCommissionPct,
          rateCardJson: application.partner.rateCardJson,
          lastRateSyncAt: application.partner.lastRateSyncAt,
          createdAt: application.partner.createdAt,
          updatedAt: application.partner.updatedAt,
        }
      : null
    return json({ application: { ...application, partner: safePartner } })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch EMI application", 422)
  }
}
