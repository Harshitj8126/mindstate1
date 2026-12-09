import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { createReturn, getReturns, type ReturnItemInput } from "@/lib/kirana-returns"
import { z } from "zod"

// ─── POST /api/v1/kirana/returns ──────────────────────────────────────────────
// Create a return against an existing OrderEvent (invoice). The engine resolves
// `refundMethod: "original_payment"` by inspecting the invoice's paymentMode.
//
// Body: { invoiceId, items: [{productId, returnedQty, condition, reason?}],
//         refundMethod: "original_payment"|"cash"|"credit"|"upi"|"bank_transfer",
//         notes? }
const itemSchema = z.object({
  productId: z.string().min(1),
  returnedQty: z.number().positive(),
  condition: z.enum(["good", "damaged", "expired"]),
  reason: z.string().max(300).optional(),
})

const createSchema = z.object({
  invoiceId: z.string().min(1),
  items: z.array(itemSchema).min(1),
  refundMethod: z.enum(["original_payment", "cash", "credit", "upi", "bank_transfer"]),
  notes: z.string().max(500).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const result = await createReturn({
      tenantId: ctx.tenant.id,
      invoiceId: parsed.data.invoiceId,
      items: parsed.data.items as ReturnItemInput[],
      refundMethod: parsed.data.refundMethod,
      notes: parsed.data.notes,
      createdBy: ctx.user.id,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_return_created",
        returnId: result.returnId,
        returnCode: result.returnCode,
        invoiceId: parsed.data.invoiceId,
        totalReturnAmount: result.totalReturnAmount,
        actualRefundMethod: result.actualRefundMethod,
      },
    }).catch(() => {})

    return json({ ...result }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create return", 500)
  }
}

// ─── GET /api/v1/kirana/returns ───────────────────────────────────────────────
// List returns. Filters: ?invoiceId=&customerId=&from=&to=&limit=&offset=
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const invoiceId = params.get("invoiceId") || undefined
  const customerId = params.get("customerId") || undefined
  const fromStr = params.get("from")
  const toStr = params.get("to")
  const limit = Math.min(200, Math.max(1, Number(params.get("limit") || 50)))
  const offset = Math.max(0, Number(params.get("offset") || 0))

  const from = fromStr ? new Date(fromStr) : undefined
  const to = toStr ? new Date(toStr) : undefined
  if (fromStr && (!from || isNaN(from.getTime()))) {
    return errorResponse("Invalid 'from' date", 422)
  }
  if (toStr && (!to || isNaN(to.getTime()))) {
    return errorResponse("Invalid 'to' date", 422)
  }

  const result = await getReturns(ctx.tenant.id, {
    invoiceId,
    customerId,
    from,
    to,
    limit,
    offset,
  })

  return json({ ...result, limit, offset })
}
