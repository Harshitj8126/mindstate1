import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import {
  createBrand,
  listBrands,
} from "@/lib/restaurant-erp/brand-service"

// ─── GET /api/v1/restaurant/brands ──────────────────────────────────────────
// List all brands for the tenant. Query: ?includeInactive=true
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const includeInactive = req.nextUrl.searchParams.get("includeInactive") === "true"
  const brands = await listBrands(ctx.tenant.id, { includeInactive })
  return json({ brands, total: brands.length })
}

// ─── POST /api/v1/restaurant/brands ──────────────────────────────────────────
const brandSchema = z.object({
  name: z.string().min(1, "Brand name is required"),
  description: z.string().optional(),
  storefrontConfig: z.record(z.unknown()).optional(),
  isActive: z.boolean().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = brandSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const brand = await createBrand(ctx.tenant.id, parsed.data)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "restaurant_brand_created",
    properties: { brandId: brand.id, name: brand.name },
  })

  return json({ brand }, 201)
}
