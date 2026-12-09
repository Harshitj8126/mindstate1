import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/asset/listings/[id] ─────────────────────────────────────────
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const listing = await db.assetListing.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!listing) return errorResponse("Listing not found", 404)
  return json({ listing })
}

// ─── PATCH /api/v1/asset/listings/[id] ────────────────────────────────────────
const updateSchema = z.object({
  title: z.string().min(2).max(200).optional(),
  description: z.string().max(5000).optional().nullable(),
  category: z.string().max(120).optional().nullable(),
  price: z.number().min(0).optional(),
  currency: z.string().max(8).optional(),
  unit: z.string().max(40).optional().nullable(),
  images: z.string().max(8000).optional().nullable(),
  tags: z.string().max(2000).optional().nullable(),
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

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const existing = await db.assetListing.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!existing) return errorResponse("Listing not found", 404)

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const data: any = { ...parsed.data }

  // Handle publish state transition — set publishedAt when flipping to true,
  // null it out when flipping to false.
  if (typeof data.isPublished === "boolean") {
    if (data.isPublished && !existing.isPublished) {
      data.publishedAt = new Date()
    } else if (!data.isPublished) {
      data.publishedAt = null
    }
  }

  // ─── Phase 1A — auto-compute discount fields from MRP + sellingPrice ────
  // If the caller supplied mrp or sellingPrice (or both), recompute the
  // discountPct / discountAmount. We use the incoming values, falling back to
  // the existing row's values when only one of the two was supplied.
  if (data.mrp !== undefined || data.sellingPrice !== undefined) {
    const mrp = data.mrp !== undefined ? data.mrp : existing.mrp
    const sellingPrice =
      data.sellingPrice !== undefined
        ? data.sellingPrice
        : existing.sellingPrice || existing.price
    if (mrp && sellingPrice && mrp > sellingPrice) {
      data.discountPct = ((mrp - sellingPrice) / mrp) * 100
      data.discountAmount = mrp - sellingPrice
    } else {
      data.discountPct = null
      data.discountAmount = null
    }
  }

  // ─── Phase 1A — fulfillmentModes array → JSON string ─────────────────────
  // The client sends an array of mode strings; we persist them as a JSON
  // string per the schema (fulfillmentModesJson column).
  if (data.fulfillmentModes !== undefined) {
    data.fulfillmentModesJson = data.fulfillmentModes && data.fulfillmentModes.length
      ? JSON.stringify(data.fulfillmentModes)
      : null
    delete data.fulfillmentModes
  }

  const listing = await db.assetListing.update({
    where: { id },
    data,
  })

  return json({ listing })
}

// ─── DELETE /api/v1/asset/listings/[id] ──────────────────────────────────────
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const existing = await db.assetListing.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!existing) return errorResponse("Listing not found", 404)

  // Delete associated inquiries (no FK relation — wipe manually)
  await db.assetInquiry.deleteMany({ where: { listingId: id } })

  await db.assetListing.delete({ where: { id } })
  return json({ success: true })
}
