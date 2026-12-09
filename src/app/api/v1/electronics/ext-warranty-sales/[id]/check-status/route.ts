import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { checkPolicyStatus as onsitegoCheck } from "@/lib/elec-erp/onsitego-service"
import { checkPolicyStatus as gowarrantyCheck } from "@/lib/elec-erp/gowarranty-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/ext-warranty-sales/[id]/check-status ────────────
// Polls the partner for the live policy status. Dispatches by the partner's
// partnerCode (looked up via the sale's partnerId).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const sale = await db.elecExtWarrantySale.findFirst({
      where: { id, tenantId: ctx.tenant.id },
      include: { partner: { select: { partnerCode: true } } },
    })
    if (!sale) return errorResponse("Warranty sale not found", 404)
    if (!sale.partner) return errorResponse("Partner record missing", 422)

    const code = sale.partner.partnerCode.toUpperCase()
    const result =
      code === "ONSITEGO"
        ? await onsitegoCheck(ctx.tenant.id, id)
        : code === "GOWARRANTY"
          ? await gowarrantyCheck(ctx.tenant.id, id)
          : null
    if (!result) return errorResponse(`Unsupported partnerCode: ${sale.partner.partnerCode}`, 422)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to check policy status", 422)
  }
}
