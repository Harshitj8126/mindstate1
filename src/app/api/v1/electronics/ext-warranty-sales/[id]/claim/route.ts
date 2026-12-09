import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { fileClaim as onsitegoClaim } from "@/lib/elec-erp/onsitego-service"
import { fileClaim as gowarrantyClaim } from "@/lib/elec-erp/gowarranty-service"
export const runtime = "nodejs"

const schema = z.object({
  claimDetails: z.record(z.any()).default({}),
})

// ─── POST /api/v1/electronics/ext-warranty-sales/[id]/claim ───────────────────
// Registers a service request against the policy. Dispatches by the partner's
// partnerCode.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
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
        ? await onsitegoClaim(ctx.tenant.id, id, parsed.data.claimDetails)
        : code === "GOWARRANTY"
          ? await gowarrantyClaim(ctx.tenant.id, id, parsed.data.claimDetails)
          : null
    if (!result) return errorResponse(`Unsupported partnerCode: ${sale.partner.partnerCode}`, 422)
    return json(result, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to file claim", 422)
  }
}
