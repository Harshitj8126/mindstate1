import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import {
  createGoodsReceivedNote,
  getGoodsReceivedNotes,
  type GrnItemInput,
} from "@/lib/kirana-purchase-orders"
import { z } from "zod"

// ─── GET /api/v1/kirana/goods-received-notes?purchaseOrderId=&supplierId=&from=&to=&limit=&offset= ──
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const purchaseOrderId = params.get("purchaseOrderId") || undefined
  const supplierId = params.get("supplierId") || undefined
  const fromStr = params.get("from")
  const toStr = params.get("to")
  const limit = Math.min(500, Math.max(1, Number(params.get("limit") || 50)))
  const offset = Math.max(0, Number(params.get("offset") || 0))

  let from: Date | undefined
  let to: Date | undefined
  if (fromStr) {
    from = new Date(fromStr)
    if (isNaN(from.getTime())) return errorResponse("Invalid 'from' date", 422)
  }
  if (toStr) {
    to = new Date(toStr)
    if (isNaN(to.getTime())) return errorResponse("Invalid 'to' date", 422)
  }

  try {
    const result = await getGoodsReceivedNotes(ctx.tenant.id, {
      purchaseOrderId,
      supplierId,
      from,
      to,
      limit,
      offset,
    })
    return json({ ...result, limit, offset })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch goods received notes", 500)
  }
}

// ─── POST /api/v1/kirana/goods-received-notes ────────────────────────────────
const itemSchema = z.object({
  itemId: z.string().optional(),
  name: z.string().min(1).max(200),
  orderedQty: z.number().nonnegative(),
  receivedQty: z.number().nonnegative(),
  batchNo: z.string().max(60).optional(),
  expiryDate: z.string().datetime().optional(),
  condition: z.string().max(60).optional(),
})

const createSchema = z.object({
  purchaseOrderId: z.string().optional(),
  supplierId: z.string().optional(),
  items: z.array(itemSchema).min(1).max(200),
  notes: z.string().max(1000).optional(),
  unitPrices: z.record(z.string(), z.number().nonnegative()).optional(),
  autoCreatePurchase: z.boolean().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const rawBody = await req.json().catch(() => ({}))
  const body: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(rawBody)) {
    if (v === undefined || v === "") continue
    body[k] = v
  }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const result = await createGoodsReceivedNote(ctx.tenant.id, {
      purchaseOrderId: parsed.data.purchaseOrderId,
      supplierId: parsed.data.supplierId,
      items: parsed.data.items.map((it) => ({
        ...it,
        expiryDate: it.expiryDate ? new Date(it.expiryDate) : undefined,
      })) as GrnItemInput[],
      notes: parsed.data.notes,
      unitPrices: parsed.data.unitPrices,
      autoCreatePurchase: parsed.data.autoCreatePurchase,
      createdBy: ctx.user.id,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_grn_created",
        grnId: result.grn.id,
        grnNumber: result.grn.grnNumber,
        totalAmount: result.grn.totalAmount,
        stockMovements: result.stockMovements.length,
        purchaseRecordId: result.purchaseRecordId,
        poStatusUpdate: result.purchaseOrderStatusUpdate,
      },
    }).catch(() => {})

    return json(
      {
        goodsReceivedNote: result.grn,
        stockMovements: result.stockMovements,
        purchaseRecordId: result.purchaseRecordId,
        purchaseOrderStatusUpdate: result.purchaseOrderStatusUpdate,
      },
      201
    )
  } catch (err: any) {
    const msg = err?.message || "Failed to create goods received note"
    if (/not found|non-positive|negative/i.test(msg)) {
      return errorResponse(msg, 400)
    }
    return errorResponse(msg, 500)
  }
}
