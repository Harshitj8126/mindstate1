import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/products?category=...&lowStock=true&search=...
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const category = req.nextUrl.searchParams.get("category")
  const lowStock = req.nextUrl.searchParams.get("lowStock") === "true"
  const search = req.nextUrl.searchParams.get("search")

  const where: any = { tenantId: ctx.tenant.id, isActive: true }
  if (category) where.category = category
  if (lowStock) where.quantity = { lte: db.salonProduct.fields.lowStockThreshold } // SQLite doesn't support cross-column comparison; we'll filter in JS
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { brand: { contains: search } },
      { sku: { contains: search } },
      { barcode: { contains: search } },
    ]
  }

  let products = await db.salonProduct.findMany({
    where,
    include: { _count: { select: { stockMovements: true } } },
    orderBy: { name: "asc" },
  })

  if (lowStock) products = products.filter(p => p.quantity <= p.lowStockThreshold)

  return json({ products, count: products.length })
}

const productSchema = z.object({
  name: z.string().min(1),
  brand: z.string().optional().nullable(),
  category: z.string().optional(),
  sku: z.string().optional().nullable(),
  barcode: z.string().optional().nullable(),
  unit: z.string().default("pcs"),
  quantity: z.number().min(0).default(0),
  lowStockThreshold: z.number().min(0).default(5),
  costPrice: z.number().min(0).optional().nullable(),
  sellPrice: z.number().min(0).optional().nullable(),
  reorderQty: z.number().min(0).default(10),
  supplier: z.string().optional().nullable(),
})

// POST /api/v1/salon/products — create a product
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = productSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const product = await db.salonProduct.create({
    data: {
      tenantId: ctx.tenant.id,
      ...parsed.data,
      brand: parsed.data.brand || null,
      sku: parsed.data.sku || null,
      barcode: parsed.data.barcode || null,
      costPrice: parsed.data.costPrice || null,
      sellPrice: parsed.data.sellPrice || null,
      supplier: parsed.data.supplier || null,
    },
  })

  // If quantity > 0, record initial stock movement
  if (parsed.data.quantity > 0) {
    await db.salonStockMovement.create({
      data: {
        tenantId: ctx.tenant.id,
        productId: product.id,
        type: "in",
        quantity: parsed.data.quantity,
        note: "Initial stock",
      },
    })
  }

  return json({ product }, 201)
}
