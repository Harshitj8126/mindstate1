import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { syncRateCard as bajajSync } from "@/lib/elec-erp/bajaj-emi-service"
import { syncRateCard as hdfcSync } from "@/lib/elec-erp/hdfc-emi-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/emi-partners/[id]/sync-rates ────────────────────
// Looks up the partner, dispatches to the corresponding service based on
// partnerCode, and returns the freshly synced rate card.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const partner = await db.elecEmiPartner.findFirst({
      where: { id, tenantId: ctx.tenant.id },
      select: { id: true, partnerCode: true },
    })
    if (!partner) return errorResponse("EMI partner not found", 404)

    let rateCard: Record<number, number>
    switch (partner.partnerCode) {
      case "BAJAJ":
        rateCard = await bajajSync(ctx.tenant.id, id)
        break
      case "HDFC":
        rateCard = await hdfcSync(ctx.tenant.id, id)
        break
      default:
        return errorResponse(`Unsupported partner code: ${partner.partnerCode}`, 422)
    }

    return json({
      partnerId: id,
      partnerCode: partner.partnerCode,
      rateCard,
      syncedAt: new Date().toISOString(),
    })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to sync rate card", 422)
  }
}
