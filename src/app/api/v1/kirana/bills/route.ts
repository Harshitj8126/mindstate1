import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { createBill, getBills, type BillItemInput } from "@/lib/kirana-bills"
import { z } from "zod"

// ─── GET /api/v1/kirana/bills?supplierId=&paymentStatus=&approvalStatus=&from=&to=&limit=&offset= ──
// List supplier Bill accounting rows (the bills the kirana store receives from
// its wholesalers / distributors when purchasing stock). Filters by supplier,
// payment status, approval status, and bill date range.
//
// NOTE: This route handles the Bill accounting model. For BillScan (image-OCR
// of supplier invoices), see /api/v1/kirana/bill-scans.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const supplierId = params.get("supplierId") || undefined
  const paymentStatus = params.get("paymentStatus") || undefined
  const approvalStatus = params.get("approvalStatus") || undefined
  const fromStr = params.get("from")
  const toStr = params.get("to")
  const limit = Math.min(1000, Math.max(1, Number(params.get("limit") || 50)))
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
    const result = await getBills(ctx.tenant.id, {
      supplierId,
      paymentStatus,
      approvalStatus,
      from,
      to,
      limit,
      offset,
    })
    return json({ ...result, limit, offset })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch bills", 500)
  }
}

// ─── POST /api/v1/kirana/bills ───────────────────────────────────────────────
// Book a supplier invoice (the bill a kirana store receives when purchasing
// stock from a wholesaler / distributor). Computes the GST split per line
// (CGST/SGST for intra-state, IGST for inter-state) using the supplier's state
// vs the buyer's state. Generates a sequential billNo: BILL-YYYYMMDD-{seq}.
// Increments Supplier.outstandingBalance + Supplier.totalPurchases inside a
// transaction so the books stay consistent.
//
// Body: { supplierId?, supplierInvoiceNo?, billDate, dueDate?,
//         items: [{ itemId?, name, qty, purchaseRate, taxRate, hsnCode?, discount? }],
//         itemDiscount?, billDiscount?, shippingCharges?, paymentStatus?, notes?,
//         buyerState? }
const itemSchema = z.object({
  itemId: z.string().optional(),
  name: z.string().min(1).max(200),
  qty: z.number().positive(),
  purchaseRate: z.number().nonnegative(),
  taxRate: z.number().nonnegative(),
  hsnCode: z.string().max(20).nullable().optional(),
  discount: z.number().nonnegative().optional(),
})

const createSchema = z.object({
  supplierId: z.string().optional(),
  supplierInvoiceNo: z.string().max(120).optional(),
  billDate: z.string().datetime().optional(),
  dueDate: z.string().datetime().nullable().optional(),
  items: z.array(itemSchema).min(1).max(200),
  itemDiscount: z.number().nonnegative().optional(),
  billDiscount: z.number().nonnegative().optional(),
  shippingCharges: z.number().nonnegative().optional(),
  paymentStatus: z.enum(["unpaid", "partial", "paid"]).optional(),
  notes: z.string().max(1000).optional(),
  buyerState: z.string().max(80).nullable().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const rawBody = await req.json().catch(() => ({}))
  const body: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(rawBody)) {
    if (v === undefined) continue
    if (v === "" && !["supplierInvoiceNo", "dueDate", "notes", "buyerState", "hsnCode"].includes(k)) continue
    body[k] = v
  }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const bill = await createBill(ctx.tenant.id, {
      supplierId: parsed.data.supplierId,
      supplierInvoiceNo: parsed.data.supplierInvoiceNo,
      billDate: parsed.data.billDate ? new Date(parsed.data.billDate) : undefined,
      dueDate: parsed.data.dueDate ? new Date(parsed.data.dueDate) : undefined,
      items: parsed.data.items as BillItemInput[],
      itemDiscount: parsed.data.itemDiscount,
      billDiscount: parsed.data.billDiscount,
      shippingCharges: parsed.data.shippingCharges,
      paymentStatus: parsed.data.paymentStatus,
      notes: parsed.data.notes,
      buyerState: parsed.data.buyerState ?? null,
      createdBy: ctx.user.id,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_bill_created",
        billId: bill.id,
        billNo: bill.billNo,
        totalAmount: bill.totalAmount,
        supplierId: bill.supplierId,
      },
    }).catch(() => {})

    return json({ bill }, 201)
  } catch (err: any) {
    const msg = err?.message || "Failed to create bill"
    if (/not found|not active|non-positive|negative/i.test(msg)) {
      return errorResponse(msg, 400)
    }
    return errorResponse(msg, 500)
  }
}
