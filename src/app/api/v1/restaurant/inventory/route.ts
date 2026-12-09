import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { isVerticalMatch } from "@/lib/plans"
import { z } from "zod"
import {
  createInventoryItem,
  listInventory,
  getExpiringSoon,
} from "@/lib/restaurant-erp/inventory-service"

// ─── GET /api/v1/restaurant/inventory ────────────────────────────────────────
// List inventory items with filters: branchId, category, expiringBefore
// (ISO date). Or ?expiringSoon=3 to fetch items expiring in next 3 days.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (!isVerticalMatch(ctx.tenant.businessType, "restaurant")) {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const branchId = req.nextUrl.searchParams.get("branchId")
  const category = req.nextUrl.searchParams.get("category")
  const expiringBefore = req.nextUrl.searchParams.get("expiringBefore")
  const expiringSoonDays = req.nextUrl.searchParams.get("expiringSoon")

  // Convenience: ?expiringSoon=3 → fetch items expiring in next 3 days
  if (expiringSoonDays) {
    const days = Number(expiringSoonDays) || 3
    const items = await getExpiringSoon(ctx.tenant.id, days)
    return json({ items, total: items.length, expiringWithinDays: days })
  }

  const filter: any = {}
  if (branchId) filter.branchId = branchId
  if (category) filter.category = category
  if (expiringBefore) {
    const d = new Date(expiringBefore)
    if (!isNaN(d.getTime())) filter.expiringBefore = d
  }

  const items = await listInventory(ctx.tenant.id, filter)
  return json({ items, total: items.length })
}

// ─── POST /api/v1/restaurant/inventory ───────────────────────────────────────
const inventorySchema = z.object({
  name: z.string().min(1, "Item name is required"),
  category: z.string().optional(), // perishable|dry|packaging|beverage
  unitOfMeasure: z.string().optional(), // kg|g|L|ml|piece|pack|box
  currentStock: z.number().min(0).optional(),
  reorderPoint: z.number().min(0).optional(),
  reorderQty: z.number().min(0).optional(),
  unitCost: z.number().min(0).optional(),
  expiryDate: z.string().nullable().optional(),
  batchNumber: z.string().nullable().optional(),
  vendorId: z.string().nullable().optional(),
  branchId: z.string().nullable().optional(),
  parLevelGreen: z.number().nullable().optional(),
  parLevelYellow: z.number().nullable().optional(),
  parLevelRed: z.number().nullable().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (!isVerticalMatch(ctx.tenant.businessType, "restaurant")) {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = inventorySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const item = await createInventoryItem(ctx.tenant.id, parsed.data)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "restaurant_inventory_created",
    properties: {
      inventoryId: item.id,
      name: item.name,
      category: item.category,
      unitCost: item.unitCost,
    },
  })

  return json({ item }, 201)
}
