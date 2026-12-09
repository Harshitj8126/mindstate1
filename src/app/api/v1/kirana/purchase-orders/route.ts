import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import {
  createPurchaseOrder,
  getPurchaseOrders,
  type PurchaseOrderItemInput,
} from "@/lib/kirana-purchase-orders"
import { z } from "zod"

// ─── GET /api/v1/kirana/purchase-orders?supplierId=&status=&from=&to=&limit=&offset= ──
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const supplierId = params.get("supplierId") || undefined
  const status = params.get("status") || undefined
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
    const result = await getPurchaseOrders(ctx.tenant.id, {
      supplierId,
      status,
      from,
      to,
      limit,
      offset,
    })
    return json({ ...result, limit, offset })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch purchase orders", 500)
  }
}

// ─── POST /api/v1/kirana/purchase-orders ─────────────────────────────────────
const itemSchema = z.object({
  itemId: z.string().optional(),
  name: z.string().min(1).max(200),
  quantity: z.number().positive(),
  unitPrice: z.number().nonnegative(),
  taxRate: z.number().nonnegative().optional(),
})

const createSchema = z.object({
  supplierId: z.string().optional(),
  items: z.array(itemSchema).min(1).max(200),
  expectedDate: z.string().datetime().optional(),
  notes: z.string().max(1000).optional(),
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
    const record = await createPurchaseOrder(ctx.tenant.id, {
      supplierId: parsed.data.supplierId,
      items: parsed.data.items as PurchaseOrderItemInput[],
      expectedDate: parsed.data.expectedDate ? new Date(parsed.data.expectedDate) : undefined,
      notes: parsed.data.notes,
      createdBy: ctx.user.id,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_purchase_order_created",
        poId: record.id,
        poNumber: record.poNumber,
        totalAmount: record.totalAmount,
      },
    }).catch(() => {})

    return json({ purchaseOrder: record }, 201)
  } catch (err: any) {
    const msg = err?.message || "Failed to create purchase order"
    if (/not found|non-positive|negative/i.test(msg)) {
      return errorResponse(msg, 400)
    }
    return errorResponse(msg, 500)
  }
}
