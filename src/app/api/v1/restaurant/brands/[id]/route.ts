import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"
import {
  updateBrand,
  deleteBrand,
  getBrandWithStats,
} from "@/lib/restaurant-erp/brand-service"

// ─── GET /api/v1/restaurant/brands/[id] ───────────────────────────────────────
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const brand = await getBrandWithStats(ctx.tenant.id, id)
  if (!brand) return errorResponse("Brand not found", 404)
  return json({ brand })
}

// ─── PATCH /api/v1/restaurant/brands/[id] ────────────────────────────────────
const updateSchema = z.object({
  name: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  storefrontConfig: z.record(z.unknown()).nullable().optional(),
  isActive: z.boolean().optional(),
})

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const brand = await updateBrand(ctx.tenant.id, id, parsed.data)
    return json({ brand })
  } catch (err: any) {
    return errorResponse(err.message || "Update failed", 404)
  }
}

// ─── DELETE /api/v1/restaurant/brands/[id] ───────────────────────────────────
// Per PRD §10.2: prefer setting isActive=false. Hard delete is blocked if
// menu items or orders reference the brand. The caller can PATCH isActive=false
// to soft-delete.
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const result = await deleteBrand(ctx.tenant.id, id)
  if (!result.deleted) {
    // Either not found, or blocked by menu items/orders — return 409.
    return errorResponse(result.reason || "Brand cannot be deleted", 409)
  }
  return json({ success: true, deleted: true })
}
