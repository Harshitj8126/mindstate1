import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createPriceList, getPriceLists } from "@/lib/msme-erp/price-list-service"
export const runtime = "nodejs"

const schema = z.object({
  productId: z.string().optional(),
  serviceId: z.string().optional(),
  name: z.string(),
  customerSegment: z.string(),
  effectiveFrom: z.string(),
  effectiveUntil: z.string().optional(),
  discountType: z.enum(["percentage", "flat_amount", "override_price"]),
  discountValue: z.number(),
  minOrderQty: z.number().optional(),
  isActive: z.boolean().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const filter = {
    productId: url.searchParams.get("productId") || undefined,
    serviceId: url.searchParams.get("serviceId") || undefined,
    customerSegment: url.searchParams.get("customerSegment") || undefined,
    isActive: url.searchParams.get("isActive") === "true" ? true : undefined,
  }
  const priceLists = await getPriceLists(ctx.tenant.id, filter)
  return json({ priceLists })
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const priceList = await createPriceList(ctx.tenant.id, {
      ...parsed.data,
      effectiveFrom: new Date(parsed.data.effectiveFrom),
      effectiveUntil: parsed.data.effectiveUntil ? new Date(parsed.data.effectiveUntil) : undefined,
    })
    return json({ priceList }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create price list", 422)
  }
}
