import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const [warehouses, stocks, transfers] = await Promise.all([
      db.warehouse.findMany({
        where: { tenantId: ctx.tenant.id, isActive: true },
        include: { _count: { select: { stocks: true } } },
        orderBy: { createdAt: "asc" },
      }),
      db.warehouseStock.findMany({
        where: { tenantId: ctx.tenant.id },
        include: { warehouse: { select: { id: true, name: true } } },
        orderBy: { updatedAt: "desc" },
        take: 100,
      }),
      db.stockTransfer.findMany({
        where: { tenantId: ctx.tenant.id },
        include: {
          fromWarehouse: { select: { id: true, name: true } },
          toWarehouse: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ])
    const totalValuation = stocks.reduce((s, r) => s + r.quantity * r.unitCost, 0)
    return json({ warehouses, stocks, transfers, totalValuation })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to load warehouses", 500)
  }
}

const createSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("warehouse"),
    name: z.string().min(1),
    code: z.string().optional(),
    location: z.string().optional(),
    city: z.string().optional(),
    isDefault: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("stock"),
    warehouseId: z.string().min(1),
    itemName: z.string().min(1),
    sku: z.string().optional(),
    batchNumber: z.string().optional(),
    serialNumber: z.string().optional(),
    quantity: z.number().nonnegative(),
    reorderPoint: z.number().nonnegative().optional(),
    unitCost: z.number().nonnegative().optional(),
  }),
])

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  try {
    if (parsed.data.kind === "warehouse") {
      const warehouse = await db.warehouse.create({
        data: {
          tenantId: ctx.tenant.id,
          name: parsed.data.name,
          code: parsed.data.code || null,
          location: parsed.data.location || null,
          city: parsed.data.city || null,
          isDefault: !!parsed.data.isDefault,
        },
      })
      return json({ warehouse }, 201)
    }

    const wh = await db.warehouse.findFirst({
      where: { id: parsed.data.warehouseId, tenantId: ctx.tenant.id },
    })
    if (!wh) return errorResponse("Warehouse not found", 404)

    const stock = await db.warehouseStock.create({
      data: {
        tenantId: ctx.tenant.id,
        warehouseId: parsed.data.warehouseId,
        itemName: parsed.data.itemName,
        sku: parsed.data.sku || null,
        batchNumber: parsed.data.batchNumber || null,
        serialNumber: parsed.data.serialNumber || null,
        quantity: parsed.data.quantity,
        reorderPoint: parsed.data.reorderPoint ?? 5,
        unitCost: parsed.data.unitCost ?? 0,
      },
    })
    return json({ stock }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to save warehouse record", 500)
  }
}
