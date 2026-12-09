import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import {
  createPurchase,
  type CreatePurchaseInput,
  type PurchaseItemInput,
} from "@/lib/kirana-supplier"
import { z } from "zod"

// ─── GET /api/v1/kirana/purchases?supplierId=&from=&to=&limit= ────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const supplierId = params.get("supplierId") || undefined
  const fromStr = params.get("from")
  const toStr = params.get("to")
  const status = params.get("status") || undefined
  const limit = Math.min(200, Math.max(1, Number(params.get("limit") || 50)))
  const offset = Math.max(0, Number(params.get("offset") || 0))

  const where: {
    tenantId: string
    supplierId?: string
    status?: string
    purchaseDate?: { gte?: Date; lte?: Date }
  } = { tenantId: ctx.tenant.id }
  if (supplierId) where.supplierId = supplierId
  if (status) where.status = status
  if (fromStr || toStr) {
    where.purchaseDate = {}
    if (fromStr) where.purchaseDate.gte = new Date(fromStr)
    if (toStr) where.purchaseDate.lte = new Date(toStr)
  }

  const [purchases, total] = await Promise.all([
    db.purchaseRecord.findMany({
      where,
      orderBy: { purchaseDate: "desc" },
      take: limit,
      skip: offset,
      include: {
        supplier: {
          select: { id: true, businessName: true, contactNo: true },
        },
      },
    }),
    db.purchaseRecord.count({ where }),
  ])

  return json({ purchases, total, limit, offset })
}

// ─── POST /api/v1/kirana/purchases ────────────────────────────────────────────
// Create a purchase (stock-in) record. Each item either attaches to an existing
// product (by productId) or creates a new InventoryItem. Stock is incremented
// and a StockMovement row (type=PURCHASE) is logged for each line.
const itemSchema = z.object({
  productId: z.string().optional(),
  name: z.string().min(1).max(200),
  brand: z.string().max(120).optional(),
  quantity: z.number().positive(),
  unit: z.string().max(40),
  unitCost: z.number().nonnegative(),
  gstRate: z.number().nonnegative().optional(),
  hsnCode: z.string().max(20).optional(),
  mrp: z.number().nonnegative().optional(),
  packSize: z.string().max(40).optional(),
  barcode: z.string().max(80).optional(),
})

const createSchema = z.object({
  supplierId: z.string().optional(),
  items: z.array(itemSchema).min(1),
  paymentMode: z.enum(["cash", "upi", "card", "bank_transfer", "credit"]),
  paidAmount: z.number().nonnegative().optional(),
  billScanId: z.string().optional(),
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
    const result = await createPurchase({
      tenantId: ctx.tenant.id,
      supplierId: parsed.data.supplierId,
      items: parsed.data.items as PurchaseItemInput[],
      paymentMode: parsed.data.paymentMode,
      paidAmount: parsed.data.paidAmount,
      billScanId: parsed.data.billScanId,
      notes: parsed.data.notes,
      createdBy: ctx.user.id,
    } as CreatePurchaseInput)

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_purchase_created",
        purchaseId: result.purchaseId,
        purchaseCode: result.purchaseCode,
        totalAmount: result.totalAmount,
      },
    }).catch(() => {})

    return json({ purchase: result }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create purchase", 500)
  }
}
