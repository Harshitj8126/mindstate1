import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/electronics/sales ───────────────────────────────────────────
// List sales with filters: search (customerName, customerPhone, invoiceNumber,
// serialNumber, productName), warrantyExpiring (within next 30 days), status
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "electronics") {
    return errorResponse("Electronics module is only available for electronics businesses", 403)
  }

  const search = req.nextUrl.searchParams.get("search")
  const warrantyExpiring = req.nextUrl.searchParams.get("warrantyExpiring")
  const status = req.nextUrl.searchParams.get("status")
  const customerPhone = req.nextUrl.searchParams.get("customerPhone")

  const now = new Date()
  const next30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status
  if (customerPhone) where.customerPhone = customerPhone
  if (warrantyExpiring === "true") {
    where.warrantyEndDate = { gte: now, lte: next30Days }
    if (status !== "returned") {
      where.status = { in: ["sold", "exchanged"] }
    }
  }
  if (search) {
    where.OR = [
      { customerName: { contains: search } },
      { customerPhone: { contains: search } },
      { customerEmail: { contains: search } },
      { invoiceNumber: { contains: search } },
      { serialNumber: { contains: search } },
      { productName: { contains: search } },
    ]
  }

  const [sales, total, byStatus, warrantyExpiringCount] = await Promise.all([
    db.elecSale.findMany({
      where,
      orderBy: { saleDate: "desc" },
      take: 100,
      include: { product: { select: { id: true, name: true, brand: true, model: true, category: true, warrantyMonths: true } } },
    }),
    db.elecSale.count({ where }),
    db.elecSale.groupBy({
      by: ["status"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
    db.elecSale.count({
      where: {
        tenantId: ctx.tenant.id,
        warrantyEndDate: { gte: now, lte: next30Days },
        status: { in: ["sold", "exchanged"] },
      },
    }),
  ])

  return json({
    sales,
    total,
    statusCounts: byStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    warrantyExpiringCount,
  })
}

// ─── POST /api/v1/electronics/sales ───────────────────────────────────────────
// Auto-calculate warrantyEndDate from product.warrantyMonths
const saleSchema = z.object({
  productId: z.string().min(1, "Product is required"),
  customerName: z.string().min(1, "Customer name is required"),
  customerPhone: z.string().min(1, "Customer phone is required"),
  customerEmail: z.string().email().optional().or(z.literal("")),
  invoiceNumber: z.string().min(1, "Invoice number is required"),
  salePrice: z.number().min(0, "Sale price must be >= 0"),
  serialNumber: z.string().optional(),
  saleDate: z.string().optional(),         // ISO date string
  warrantyStartDate: z.string().optional(), // ISO date string
  status: z.enum(["sold", "returned", "exchanged"]).optional(),
  notes: z.string().optional(),
  conversationId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "electronics") {
    return errorResponse("Electronics module is only available for electronics businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = saleSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  // Look up the product (must belong to this tenant) for warrantyMonths + productName
  const product = await db.elecProduct.findFirst({
    where: { id: parsed.data.productId, tenantId: ctx.tenant.id },
  })
  if (!product) return errorResponse("Product not found in your catalog", 404)

  // Compute sale date + warranty start date
  const saleDate = parsed.data.saleDate ? new Date(parsed.data.saleDate) : new Date()
  const warrantyStart = parsed.data.warrantyStartDate ? new Date(parsed.data.warrantyStartDate) : saleDate
  if (isNaN(saleDate.getTime())) return errorResponse("Invalid saleDate", 422)
  if (isNaN(warrantyStart.getTime())) return errorResponse("Invalid warrantyStartDate", 422)

  // Auto-calculate warranty end date from product.warrantyMonths
  const warrantyEnd = new Date(warrantyStart)
  warrantyEnd.setMonth(warrantyEnd.getMonth() + (product.warrantyMonths || 0))

  // Decrement stock (if product is in stock and sale is "sold")
  const saleStatus = parsed.data.status || "sold"
  if (saleStatus === "sold" && product.stockQuantity > 0) {
    await db.elecProduct.update({
      where: { id: product.id },
      data: { stockQuantity: { decrement: 1 } },
    })
  }

  // Strip date string fields and assemble DB payload
  const { saleDate: _sd, warrantyStartDate: _wsd, customerEmail, ...rest } = parsed.data
  const data: any = {
    ...rest,
    productName: product.name,
    saleDate,
    warrantyStartDate: warrantyStart,
    warrantyEndDate: warrantyEnd,
    customerEmail: customerEmail || null,
    status: saleStatus,
    tenantId: ctx.tenant.id,
  }

  const sale = await db.elecSale.create({ data })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "elec_sale_created",
    properties: {
      saleId: sale.id,
      productName: sale.productName,
      customerName: sale.customerName,
      invoiceNumber: sale.invoiceNumber,
      warrantyEnd: sale.warrantyEndDate.toISOString(),
    },
  })

  return json({ sale }, 201)
}
