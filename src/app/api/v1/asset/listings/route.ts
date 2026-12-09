import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/asset/listings ──────────────────────────────────────────────
// Returns all AssetListing rows for the current tenant. Optional filters:
//   ?published=true|false — filter by published state
//   ?category=…           — filter by exact category
//   ?sourceType=…          — filter by sourceType (manual|inventory_item|…)
//   ?search=…              — case-insensitive LIKE on title + description
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const sp = req.nextUrl.searchParams
  const published = sp.get("published")
  const category = sp.get("category")
  const sourceType = sp.get("sourceType")
  const search = sp.get("search")

  const where: any = { tenantId: ctx.tenant.id }
  if (published === "true") where.isPublished = true
  if (published === "false") where.isPublished = false
  if (category) where.category = category
  if (sourceType) where.sourceType = sourceType
  if (search) {
    where.OR = [
      { title: { contains: search } },
      { description: { contains: search } },
    ]
  }

  const [listings, total] = await Promise.all([
    db.assetListing.findMany({
      where,
      orderBy: [{ isPublished: "desc" }, { createdAt: "desc" }],
    }),
    db.assetListing.count({ where }),
  ])

  return json({ listings, total })
}

// ─── POST /api/v1/asset/listings ─────────────────────────────────────────────
// Create a new AssetListing. If sourceType + sourceId are provided, we verify
// the source record belongs to the tenant before creating the listing (so a
// malicious caller can't link to another tenant's products).
const createListingSchema = z.object({
  title: z.string().min(2).max(200),
  description: z.string().max(5000).optional().nullable(),
  category: z.string().max(120).optional().nullable(),
  price: z.number().min(0),
  currency: z.string().max(8).optional(),
  unit: z.string().max(40).optional().nullable(),
  images: z.string().max(8000).optional().nullable(), // JSON array of URLs
  tags: z.string().max(2000).optional().nullable(),    // JSON array of tags
  sourceType: z.enum([
    "manual", "inventory_item", "rest_menu_item", "med_drug",
    "elec_product", "salon_service", "salon_product", "travel_itinerary",
  ]).optional(),
  sourceId: z.string().max(60).optional().nullable(),
  isPublished: z.boolean().optional(),
  // ─── Phase 1A — Commerce fields ───────────────────────────────────────────
  mrp: z.number().min(0).optional().nullable(),
  sellingPrice: z.number().min(0).optional(),
  hsnCode: z.string().max(40).optional().nullable(),
  gstRate: z.number().min(0).max(100).optional().nullable(),
  isInclusiveGst: z.boolean().optional(),
  quantityInStock: z.number().min(0).optional().nullable(),
  unitOfMeasure: z.string().max(40).optional().nullable(),
  minOrderQty: z.number().min(1).optional(),
  maxOrderQty: z.number().min(1).optional().nullable(),
  countryOfOrigin: z.string().max(120).optional().nullable(),
  manufacturerName: z.string().max(200).optional().nullable(),
  manufacturerAddress: z.string().max(500).optional().nullable(),
  warrantyMonths: z.number().min(0).max(120).optional().nullable(),
  refundPolicyId: z.string().max(60).optional().nullable(),
  fulfillmentModes: z.array(z.string().max(40)).optional(),
  preparationTimeMin: z.number().min(0).max(600).optional().nullable(),
  deliveryRadiusKm: z.number().min(0).max(5000).optional().nullable(),
})

async function verifySourceBelongsToTenant(
  tenantId: string,
  sourceType: string,
  sourceId: string,
): Promise<boolean> {
  try {
    switch (sourceType) {
      case "inventory_item": {
        const r = await db.inventoryItem.findFirst({ where: { id: sourceId, tenantId } })
        return !!r
      }
      case "rest_menu_item": {
        const r = await db.restMenuItem.findFirst({ where: { id: sourceId, tenantId } })
        return !!r
      }
      case "med_drug": {
        const r = await db.medDrug.findFirst({ where: { id: sourceId, tenantId } })
        return !!r
      }
      case "elec_product": {
        const r = await db.elecProduct.findFirst({ where: { id: sourceId, tenantId } })
        return !!r
      }
      case "salon_service": {
        const r = await db.salonService.findFirst({ where: { id: sourceId, tenantId } })
        return !!r
      }
      case "salon_product": {
        const r = await db.salonProduct.findFirst({ where: { id: sourceId, tenantId } })
        return !!r
      }
      case "travel_itinerary": {
        const r = await db.travelItinerary.findFirst({ where: { id: sourceId, tenantId } })
        return !!r
      }
      default:
        return false
    }
  } catch {
    return false
  }
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = createListingSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const data = parsed.data

  // Look up storefront (optional — a listing can exist without a storefront).
  const storefront = await db.assetStorefront.findUnique({
    where: { tenantId: ctx.tenant.id },
    select: { id: true },
  })

  // Verify source ownership if a source link is provided.
  const sourceType = data.sourceType || "manual"
  let sourceId: string | null = data.sourceId ?? null
  if (sourceType !== "manual" && sourceId) {
    const ok = await verifySourceBelongsToTenant(ctx.tenant.id, sourceType, sourceId)
    if (!ok) {
      return errorResponse("The selected source does not belong to your tenant", 403)
    }
  } else if (sourceType === "manual") {
    sourceId = null
  }

  // Check for existing listing with the same source — one listing per source.
  if (sourceType !== "manual" && sourceId) {
    const existing = await db.assetListing.findFirst({
      where: { tenantId: ctx.tenant.id, sourceType, sourceId },
      select: { id: true },
    })
    if (existing) {
      return errorResponse(
        `An ASSET listing already exists for this ${sourceType.replace("_", " ")}. Edit that listing instead.`,
        409,
      )
    }
  }

  const isPublished = !!data.isPublished
  // Auto-compute discount fields from MRP + sellingPrice.
  const sellingPrice = data.sellingPrice ?? data.price
  const mrp = data.mrp ?? null
  const discountPct = mrp && sellingPrice && mrp > sellingPrice ? ((mrp - sellingPrice) / mrp) * 100 : null
  const discountAmount = mrp && sellingPrice && mrp > sellingPrice ? mrp - sellingPrice : null
  // Persist fulfillment modes as JSON string (per schema).
  const fulfillmentModesJson = data.fulfillmentModes && data.fulfillmentModes.length
    ? JSON.stringify(data.fulfillmentModes)
    : null
  const listing = await db.assetListing.create({
    data: {
      tenantId: ctx.tenant.id,
      storefrontId: storefront?.id ?? null,
      title: data.title,
      description: data.description ?? null,
      category: data.category ?? null,
      price: data.price,
      currency: data.currency ?? "INR",
      unit: data.unit ?? null,
      images: data.images ?? null,
      tags: data.tags ?? null,
      sourceType,
      sourceId,
      isPublished,
      publishedAt: isPublished ? new Date() : null,
      // Commerce fields
      mrp: mrp ?? null,
      sellingPrice,
      discountPct: discountPct ?? null,
      discountAmount: discountAmount ?? null,
      hsnCode: data.hsnCode ?? null,
      gstRate: data.gstRate ?? null,
      isInclusiveGst: data.isInclusiveGst ?? true,
      quantityInStock: data.quantityInStock ?? null,
      unitOfMeasure: data.unitOfMeasure ?? null,
      minOrderQty: data.minOrderQty ?? 1,
      maxOrderQty: data.maxOrderQty ?? null,
      countryOfOrigin: data.countryOfOrigin ?? null,
      manufacturerName: data.manufacturerName ?? null,
      manufacturerAddress: data.manufacturerAddress ?? null,
      warrantyMonths: data.warrantyMonths ?? null,
      refundPolicyId: data.refundPolicyId ?? null,
      fulfillmentModesJson,
      preparationTimeMin: data.preparationTimeMin ?? null,
      deliveryRadiusKm: data.deliveryRadiusKm ?? null,
    },
  })

  return json({ listing }, 201)
}
