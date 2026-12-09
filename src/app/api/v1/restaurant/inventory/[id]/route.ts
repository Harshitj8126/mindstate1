import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import {
  updateInventoryItem,
  safeDeleteInventoryItem,
} from "@/lib/restaurant-erp/inventory-service"

// ─── GET /api/v1/restaurant/inventory/[id] ────────────────────────────────────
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

  const item = await db.restInventory.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!item) return errorResponse("Inventory item not found", 404)
  return json({ item })
}

// ─── PATCH /api/v1/restaurant/inventory/[id] ──────────────────────────────────
// CRITICAL: if unitCost changes, the service sets lastCostChange = now() AND
// triggers recomputeRecipeCostsForIngredient(tenantId, inventoryId) to update
// all menu items using this ingredient. This is build prompt non-negotiable #3.
const updateSchema = z.object({
  name: z.string().optional(),
  category: z.string().optional(),
  unitOfMeasure: z.string().optional(),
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
    const item = await updateInventoryItem(ctx.tenant.id, id, parsed.data)
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "restaurant_inventory_updated",
      properties: {
        inventoryId: id,
        unitCostChanged: parsed.data.unitCost !== undefined,
        newUnitCost: item.unitCost,
      },
    })
    return json({ item })
  } catch (err: any) {
    return errorResponse(err.message || "Update failed", 404)
  }
}

// ─── DELETE /api/v1/restaurant/inventory/[id] ─────────────────────────────────
// Hard deletes if no menu items reference this ingredient; otherwise returns
// 409 with the reason (caller should remove the ingredient from menu recipes
// first, or set isActive=false equivalent — though RestInventory has no
// isActive field, we just block the delete to preserve recipe integrity).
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

  const result = await safeDeleteInventoryItem(ctx.tenant.id, id)
  if (!result.deleted) {
    return errorResponse(result.reason || "Cannot delete inventory item", 409)
  }
  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "restaurant_inventory_deleted",
    properties: { inventoryId: id },
  })
  return json({ success: true, deleted: true })
}
