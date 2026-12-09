import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const transfers = await db.stockTransfer.findMany({
      where: { tenantId: ctx.tenant.id },
      include: {
        fromWarehouse: { select: { id: true, name: true } },
        toWarehouse: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    })
    return json({ transfers })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list stock transfers", 500)
  }
}

const createSchema = z.object({
  fromWarehouseId: z.string().min(1),
  toWarehouseId: z.string().min(1),
  itemName: z.string().min(1),
  itemId: z.string().optional(),
  quantity: z.number().positive(),
  notes: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  if (parsed.data.fromWarehouseId === parsed.data.toWarehouseId) {
    return errorResponse("Source and destination warehouse must differ", 422)
  }

  try {
    const [fromWh, toWh] = await Promise.all([
      db.warehouse.findFirst({ where: { id: parsed.data.fromWarehouseId, tenantId: ctx.tenant.id } }),
      db.warehouse.findFirst({ where: { id: parsed.data.toWarehouseId, tenantId: ctx.tenant.id } }),
    ])
    if (!fromWh || !toWh) return errorResponse("Warehouse not found", 404)

    const count = await db.stockTransfer.count({ where: { tenantId: ctx.tenant.id } })
    const transferNumber = `TRF-${String(count + 1).padStart(4, "0")}`
    const transfer = await db.stockTransfer.create({
      data: {
        tenantId: ctx.tenant.id,
        transferNumber,
        fromWarehouseId: parsed.data.fromWarehouseId,
        toWarehouseId: parsed.data.toWarehouseId,
        itemName: parsed.data.itemName,
        itemId: parsed.data.itemId || null,
        quantity: parsed.data.quantity,
        notes: parsed.data.notes || null,
        createdBy: ctx.user.id,
      },
    })
    return json({ transfer }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create stock transfer", 500)
  }
}

const patchSchema = z.object({
  id: z.string().min(1),
  status: z.enum(["in_transit", "received", "cancelled"]),
})

export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    const existing = await db.stockTransfer.findFirst({
      where: { id: parsed.data.id, tenantId: ctx.tenant.id },
    })
    if (!existing) return errorResponse("Transfer not found", 404)
    if (existing.status === "received" || existing.status === "cancelled") {
      return errorResponse(`Transfer already ${existing.status}`, 422)
    }

    const updated = await db.$transaction(async (tx) => {
      const trf = await tx.stockTransfer.update({
        where: { id: existing.id },
        data: {
          status: parsed.data.status,
          ...(parsed.data.status === "in_transit" ? { dispatchedAt: new Date() } : {}),
          ...(parsed.data.status === "received" ? { receivedAt: new Date() } : {}),
        },
      })
      if (parsed.data.status === "received") {
        const src = await tx.warehouseStock.findFirst({
          where: { tenantId: ctx.tenant.id, warehouseId: existing.fromWarehouseId, itemName: existing.itemName },
        })
        if (src) {
          await tx.warehouseStock.update({
            where: { id: src.id },
            data: { quantity: Math.max(0, src.quantity - existing.quantity) },
          })
        }
        const dst = await tx.warehouseStock.findFirst({
          where: { tenantId: ctx.tenant.id, warehouseId: existing.toWarehouseId, itemName: existing.itemName },
        })
        if (dst) {
          await tx.warehouseStock.update({
            where: { id: dst.id },
            data: { quantity: dst.quantity + existing.quantity },
          })
        } else {
          await tx.warehouseStock.create({
            data: {
              tenantId: ctx.tenant.id,
              warehouseId: existing.toWarehouseId,
              itemName: existing.itemName,
              itemId: existing.itemId,
              quantity: existing.quantity,
              unitCost: src?.unitCost ?? 0,
            },
          })
        }
      }
      return trf
    })

    return json({ transfer: updated })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update transfer", 500)
  }
}
