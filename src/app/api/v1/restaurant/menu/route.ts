import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { isVerticalMatch } from "@/lib/plans"
import { z } from "zod"
import {
  createMenuItem,
  listMenuItems,
  type RecipeIngredient,
} from "@/lib/restaurant-erp/menu-service"

// ─── GET /api/v1/restaurant/menu ─────────────────────────────────────────────
// List menu items with filters: category, isVeg, isAvailable, isSpecial, search,
// brandId, availableOnly.
//
// Backward compat: existing filters (category, isVeg, isAvailable, isSpecial,
// search) are preserved. New filters (brandId, availableOnly) added in Phase 1.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (!isVerticalMatch(ctx.tenant.businessType, "restaurant")) {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const category = req.nextUrl.searchParams.get("category")
  const isVeg = req.nextUrl.searchParams.get("isVeg")
  const isAvailable = req.nextUrl.searchParams.get("isAvailable")
  const isSpecial = req.nextUrl.searchParams.get("isSpecial")
  const search = req.nextUrl.searchParams.get("search")
  const brandId = req.nextUrl.searchParams.get("brandId")

  // Use the new listMenuItems service when only the new filters are set, otherwise
  // fall back to the original query shape (preserves the by-category aggregation
  // that the existing dashboard expects).
  if (!isVeg && !isSpecial && !search) {
    const filter: any = {}
    if (brandId) filter.brandId = brandId
    if (category) filter.category = category
    if (isAvailable === "true") filter.availableOnly = true

    const items = await listMenuItems(ctx.tenant.id, filter)
    const total = items.length
    const byCategory = await db.restMenuItem.groupBy({
      by: ["category"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    })
    return json({
      items,
      total,
      categoryCounts: byCategory.reduce(
        (acc, c) => ({ ...acc, [c.category]: c._count }),
        {}
      ),
    })
  }

  const where: any = { tenantId: ctx.tenant.id }
  if (category) where.category = category
  if (brandId) where.brandId = brandId
  if (isVeg === "true") where.isVeg = true
  if (isVeg === "false") where.isVeg = false
  if (isAvailable === "true") where.isAvailable = true
  if (isAvailable === "false") where.isAvailable = false
  if (isSpecial === "true") where.isSpecial = true
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { description: { contains: search } },
    ]
  }

  const [items, total, byCategory] = await Promise.all([
    db.restMenuItem.findMany({
      where,
      orderBy: [{ category: "asc" }, { name: "asc" }],
    }),
    db.restMenuItem.count({ where }),
    db.restMenuItem.groupBy({
      by: ["category"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
  ])

  return json({
    items,
    total,
    categoryCounts: byCategory.reduce(
      (acc, c) => ({ ...acc, [c.category]: c._count }),
      {}
    ),
  })
}

// ─── POST /api/v1/restaurant/menu ────────────────────────────────────────────
// Backward-compat extended: original fields (name, category, description, price,
// isVeg, isJain, isVegan, isSpicy, isAvailable, isSpecial, allergens, prepTime)
// are preserved. New Phase 1 fields: brandId, channelPricing, recipeIngredients,
// modifiers, station, availableChannels, spiceLevel, dietaryTags, menuQuadrant,
// popularityRank, imageId.
//
// POST calls createMenuItem (auto brandId resolution + recipe cost recompute).
const menuSchema = z.object({
  name: z.string().min(1, "Name is required"),
  category: z.string().optional(),
  description: z.string().optional(),
  price: z.number().min(0, "Price must be >= 0"),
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

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (!isVerticalMatch(ctx.tenant.businessType, "restaurant")) {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = menuSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  // allergens came as an array; existing menu items may have stored it as a
  // raw JSON string. The new createMenuItem service handles both shapes (it
  // serializes objects to JSON strings). Pass it through as-is.
  const item = await createMenuItem(ctx.tenant.id, parsed.data as any)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "menu_item_created",
    properties: {
      itemId: (item as any)?.id,
      name: (item as any)?.name,
      category: (item as any)?.category,
      recipeCost: (item as any)?.recipeCost,
      grossMarginPct: (item as any)?.grossMarginPct,
    },
  })

  return json({ item }, 201)
}

// Export the recipe ingredient type so other modules can re-use it.
export type { RecipeIngredient }
