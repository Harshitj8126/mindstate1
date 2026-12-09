import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import {
  bulkListProducts,
  type ListProductInput,
} from "@/lib/elec-erp/asset-listing-service"
export const runtime = "nodejs"

const configSchema = z.object({
  displayPrice: z.number().min(0).optional(),
  displayMrp: z.number().min(0).optional(),
  displayDiscountPct: z.number().min(0).max(100).optional(),
  isFeatured: z.boolean().optional(),
  isClickCollect: z.boolean().optional(),
  isDelivery: z.boolean().optional(),
  deliveryRadiusKm: z.number().int().min(0).optional(),
  metaTitle: z.string().optional(),
  metaDescription: z.string().optional(),
})

const bulkSchema = z.object({
  productIds: z.array(z.string().min(1)).min(1, "productIds required (non-empty)"),
  config: configSchema.optional().default({}),
})

// ─── POST /api/v1/electronics/asset-listings/bulk ─────────────────────────────
// Bulk list multiple products on ASSET with a shared default config.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = bulkSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const d = parsed.data
  const config: ListProductInput = {
    displayPrice: d.config?.displayPrice,
    displayMrp: d.config?.displayMrp,
    displayDiscountPct: d.config?.displayDiscountPct,
    isFeatured: d.config?.isFeatured,
    isClickCollect: d.config?.isClickCollect,
    isDelivery: d.config?.isDelivery,
    deliveryRadiusKm: d.config?.deliveryRadiusKm,
    metaTitle: d.config?.metaTitle,
    metaDescription: d.config?.metaDescription,
  }
  try {
    const result = await bulkListProducts(ctx.tenant.id, d.productIds, config)
    return json({ result }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to bulk list products on ASSET", 422)
  }
}
