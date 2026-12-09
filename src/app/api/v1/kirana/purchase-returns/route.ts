import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import {
  createPurchaseReturn,
  getPurchaseReturns,
  type CreatePurchaseReturnInput,
  type PurchaseReturnItemInput,
} from "@/lib/kirana-purchase-returns"
import { z } from "zod"

// ─── GET /api/v1/kirana/purchase-returns?supplierId=&status=&from=&to=&limit=&offset= ──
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
    const result = await getPurchaseReturns(ctx.tenant.id, {
      supplierId,
      status,
      from,
      to,
      limit,
      offset,
    })
    return json({ ...result, limit, offset })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch purchase returns", 500)
  }
}

// ─── POST /api/v1/kirana/purchase-returns ────────────────────────────────────
const itemSchema = z.object({
  productName: z.string().min(1).max(200),
  itemId: z.string().optional(),
  quantity: z.number().positive(),
  rate: z.number().nonnegative(),
  condition: z.string().min(1).max(60),
  reason: z.string().max(300).optional(),
})

const createSchema = z.object({
  supplierId: z.string().optional(),
  purchaseId: z.string().optional(),
  billId: z.string().optional(),
  items: z.array(itemSchema).min(1).max(200),
  disposition: z.enum(["restock", "quarantine", "scrap", "vendor_return", "repair"]),
  notes: z.string().max(1000).optional(),
  defaultTaxRate: z.number().nonnegative().optional(),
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
    const record = await createPurchaseReturn(ctx.tenant.id, {
      supplierId: parsed.data.supplierId,
      purchaseId: parsed.data.purchaseId,
      billId: parsed.data.billId,
      items: parsed.data.items as PurchaseReturnItemInput[],
      disposition: parsed.data.disposition as CreatePurchaseReturnInput["disposition"],
      notes: parsed.data.notes,
      defaultTaxRate: parsed.data.defaultTaxRate,
      createdBy: ctx.user.id,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_purchase_return_created",
        returnId: record.id,
        returnCode: record.returnCode,
        totalAmount: record.totalAmount,
        status: record.status,
      },
    }).catch(() => {})

    return json({ purchaseReturn: record }, 201)
  } catch (err: any) {
    const msg = err?.message || "Failed to create purchase return"
    if (/not found|non-positive|negative|required/i.test(msg)) {
      return errorResponse(msg, 400)
    }
    return errorResponse(msg, 500)
  }
}
