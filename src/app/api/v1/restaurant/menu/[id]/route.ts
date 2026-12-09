import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { isVerticalMatch } from "@/lib/plans"
import { z } from "zod"
import {
  updateMenuItem,
  deleteMenuItem,
  getMenuItemWithMargin,
} from "@/lib/restaurant-erp/menu-service"

// ─── GET /api/v1/restaurant/menu/[id] ───────────────────────────────────────────
// Returns menu item + computed grossMarginPct + parsed JSON fields.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (!isVerticalMatch(ctx.tenant.businessType, "restaurant")) {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const item = await getMenuItemWithMargin(ctx.tenant.id, id)
  if (!item) return errorResponse("Menu item not found", 404)
  return json({ item })
}

// ─── PATCH /api/v1/restaurant/menu/[id] ────────────────────────────────────────
// Calls updateMenuItem (which recomputes recipeCost + grossMarginPct if
// recipeIngredients OR price changed).
const updateSchema = z.object({
  name: z.string().optional(),
  category: z.string().optional(),
  description: z.string().optional(),
  price: z.number().min(0).optional(),
  brandId: z.string().nullable().optional(),
  channelPricing: z.record(z.number()).nullable().optional(),
  recipeIngredients: z
    .array(
      z.object({
        inventoryId: z.string(),
        quantity: z.number().min(0),
        unit: z.string().optional(),
      })
    )
    .nullable()
    .optional(),
  isVeg: z.boolean().optional(),
  isJain: z.boolean().optional(),
  isVegan: z.boolean().optional(),
  isSpicy: z.boolean().optional(),
  spiceLevel: z.string().optional(),
  allergens: z.array(z.string()).nullable().optional(),
  dietaryTags: z.array(z.string()).nullable().optional(),
  modifiers: z
    .array(z.object({ name: z.string(), priceDelta: z.number() }))
    .nullable()
    .optional(),
  station: z.string().optional(),
  availableChannels: z.array(z.string()).nullable().optional(),
  prepTime: z.number().int().min(0).optional(),
  isAvailable: z.boolean().optional(),
  isSpecial: z.boolean().optional(),
  imageId: z.string().nullable().optional(),
  menuQuadrant: z.string().nullable().optional(),
  popularityRank: z.number().int().nullable().optional(),
})

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (!isVerticalMatch(ctx.tenant.businessType, "restaurant")) {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    const item = await updateMenuItem(ctx.tenant.id, id, parsed.data as any)
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "menu_item_updated",
      properties: {
        itemId: (item as any)?.id,
        recipeCost: (item as any)?.recipeCost,
        grossMarginPct: (item as any)?.grossMarginPct,
      },
    })
    return json({ item })
  } catch (err: any) {
    return errorResponse(err.message || "Update failed", 404)
  }
}

// ─── DELETE /api/v1/restaurant/menu/[id] ───────────────────────────────────────
// Soft delete (set isAvailable=false) — never hard-delete (preserve order
// history integrity).
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (!isVerticalMatch(ctx.tenant.businessType, "restaurant")) {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  try {
    const result = await deleteMenuItem(ctx.tenant.id, id)
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "menu_item_deleted",
      properties: { itemId: id, softDelete: true },
    })
    return json({ success: true, ...result })
  } catch (err: any) {
    return errorResponse(err.message || "Delete failed", 404)
  }
}
