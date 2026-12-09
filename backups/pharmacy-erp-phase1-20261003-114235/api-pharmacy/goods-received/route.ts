// GET /api/v1/pharmacy/goods-received — list GRNs
// POST /api/v1/pharmacy/goods-received — create GRN (receives goods, creates batches)
import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { receiveGoods } from "@/lib/pharmacy-erp/supplier-service"
export const runtime = "nodejs"
export const maxDuration = 30

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const grns = await db.medGoodsReceivedNote.findMany({
    where: { tenantId: ctx.tenant.id },
    orderBy: { createdAt: "desc" },
    include: { supplier: { select: { name: true } }, _count: { select: { items: true, batches: true } } },
  })
  return json({ grns })
}

const grnSchema = z.object({
  poId: z.string().optional(), supplierId: z.string(),
  invoiceNumber: z.string().optional(), invoiceDate: z.string().datetime().optional(),
  notes: z.string().optional(),
  items: z.array(z.object({
    drugId: z.string(), drugName: z.string(), batchNumber: z.string(),
    manufacturingDate: z.string().datetime().optional(), expiryDate: z.string().datetime(),
    mrp: z.number(), ptr: z.number(), quantityReceived: z.number().int().positive(),
    quantityAccepted: z.number().int().optional(), quantityRejected: z.number().int().optional(),
  })),
})
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = grnSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const grn = await receiveGoods(ctx.tenant.id, parsed.data)
    return json({ grn }, 201)
  } catch (err: any) { return errorResponse(err?.message || "Failed to receive goods", 500) }
}
