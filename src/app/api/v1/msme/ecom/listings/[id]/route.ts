import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

const updateSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  price: z.number().positive().optional(),
  mrp: z.number().positive().optional(),
  imageUrl: z.string().optional(),
  isB2c: z.boolean().optional(),
  isB2b: z.boolean().optional(),
  minOrderQty: z.number().int().positive().optional(),
  maxOrderQty: z.number().int().positive().optional(),
  stockQty: z.number().int().optional(),
  isAvailable: z.boolean().optional(),
  assetCategoryId: z.string().optional(),
  status: z.enum(["draft", "active", "paused", "archived"]).optional(),
})

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const listing = await db.msmeEcomListing.findFirst({ where: { id, tenantId: ctx.tenant.id } })
    if (!listing) return errorResponse("Listing not found", 404)
    return json({ listing })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch listing", 422)
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = updateSchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const existing = await db.msmeEcomListing.findFirst({ where: { id, tenantId: ctx.tenant.id } })
    if (!existing) return errorResponse("Listing not found", 404)
    const data: any = { ...parsed.data }
    if (parsed.data.mrp && parsed.data.price) {
      data.discountPct = Math.round(((parsed.data.mrp - parsed.data.price) / parsed.data.mrp) * 100)
    }
    const listing = await db.msmeEcomListing.update({ where: { id }, data })
    return json({ listing })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update listing", 422)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const existing = await db.msmeEcomListing.findFirst({ where: { id, tenantId: ctx.tenant.id } })
    if (!existing) return errorResponse("Listing not found", 404)
    const listing = await db.msmeEcomListing.update({ where: { id }, data: { status: "archived" } })
    return json({ listing })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to archive listing", 422)
  }
}
