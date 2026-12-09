import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import {
  listProduct,
  getListings,
  type ListProductInput,
} from "@/lib/elec-erp/asset-listing-service"
export const runtime = "nodejs"

const listSchema = z.object({
  productId: z.string().min(1, "productId required"),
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

// ─── POST /api/v1/electronics/asset-listings ──────────────────────────────────
// List a single product on ASSET.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = listSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const d = parsed.data
  const input: ListProductInput = {
    displayPrice: d.displayPrice,
    displayMrp: d.displayMrp,
    displayDiscountPct: d.displayDiscountPct,
    isFeatured: d.isFeatured,
    isClickCollect: d.isClickCollect,
    isDelivery: d.isDelivery,
    deliveryRadiusKm: d.deliveryRadiusKm,
    metaTitle: d.metaTitle,
    metaDescription: d.metaDescription,
  }
  try {
    const listing = await listProduct(ctx.tenant.id, d.productId, input)
    return json({ listing }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list product on ASSET", 422)
  }
}

// ─── GET /api/v1/electronics/asset-listings ───────────────────────────────────
// List listings. Filter: status, isFeatured, page, pageSize.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1)
  const pageSize = Math.min(Math.max(parseInt(sp.get("pageSize") || "20", 10) || 20, 1), 100)
  const status = sp.get("status") || undefined
  const isFeaturedRaw = sp.get("isFeatured")
  const isFeatured =
    isFeaturedRaw === "true" ? true :
    isFeaturedRaw === "false" ? false : undefined

  try {
    const result = await getListings(ctx.tenant.id, { status, isFeatured, page, pageSize })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list ASSET listings", 422)
  }
}
