// GET /api/v1/pharmacy/batches — list batches for a drug (FEFO order)
// POST /api/v1/pharmacy/batches — manually add a batch

import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getBatchesForDrug, addBatchStock } from "@/lib/pharmacy-erp/inventory-service"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const drugId = url.searchParams.get("drugId")
  if (!drugId) return errorResponse("drugId query parameter required", 422)
  const batches = await getBatchesForDrug(ctx.tenant.id, drugId)
  return json({ batches })
}

const batchSchema = z.object({
  drugId: z.string(),
  batchNumber: z.string().min(1),
  manufacturingDate: z.string().datetime().optional(),
  expiryDate: z.string().datetime(),
  mrp: z.number(),
  ptr: z.number(),
  quantity: z.number().int().positive(),
  supplierId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = batchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)

  try {
    const batch = await db.medBatch.create({
      data: {
        tenantId: ctx.tenant.id,
        drugId: parsed.data.drugId,
        batchNumber: parsed.data.batchNumber,
        manufacturingDate: parsed.data.manufacturingDate ? new Date(parsed.data.manufacturingDate) : null,
        expiryDate: new Date(parsed.data.expiryDate),
        mrp: parsed.data.mrp,
        ptr: parsed.data.ptr,
        quantityReceived: parsed.data.quantity,
        currentStock: parsed.data.quantity,
        supplierId: parsed.data.supplierId || null,
      },
    })
    await db.medDrug.update({ where: { id: parsed.data.drugId }, data: { stockQuantity: { increment: parsed.data.quantity } } })
    return json({ batch }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create batch", 500)
  }
}
