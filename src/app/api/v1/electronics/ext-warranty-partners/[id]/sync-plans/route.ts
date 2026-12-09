import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getPlanCatalog as onsitegoSync } from "@/lib/elec-erp/onsitego-service"
import { getPlanCatalog as gowarrantySync } from "@/lib/elec-erp/gowarranty-service"
export const runtime = "nodejs"

const schema = z.object({
  productId: z.string().optional(),
})

// ─── POST /api/v1/electronics/ext-warranty-partners/[id]/sync-plans ────────────
// Dispatches to onsitego or gowarranty service based on partnerCode. Body:
// { productId? }. If productId is omitted, fetches the first product as a
// representative price tier (so the catalog is at least populated).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any = {}; try { body = await req.json() } catch { /* allow empty body */ }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const partner = await db.elecExtWarrantyPartner.findFirst({
      where: { id, tenantId: ctx.tenant.id },
      select: { id: true, partnerCode: true, isActive: true },
    })
    if (!partner) return errorResponse("Warranty partner not found", 404)

    let productId = parsed.data.productId
    if (!productId) {
      const anyProduct = await db.elecProduct.findFirst({
        where: { tenantId: ctx.tenant.id, isActive: true },
        select: { id: true },
        orderBy: { createdAt: "desc" },
      })
      if (!anyProduct) return errorResponse("No products available to sync plans against", 422)
      productId = anyProduct.id
    }

    const code = partner.partnerCode.toUpperCase()
    if (code === "ONSITEGO") {
      const result = await onsitegoSync(ctx.tenant.id, productId)
      return json({ result })
    }
    if (code === "GOWARRANTY") {
      const result = await gowarrantySync(ctx.tenant.id, productId)
      return json({ result })
    }
    return errorResponse(`Sync not supported for partnerCode ${partner.partnerCode}`, 422)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to sync partner plans", 422)
  }
}
