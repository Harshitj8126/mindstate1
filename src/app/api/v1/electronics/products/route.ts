import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/electronics/products ───────────────────────────────────────
// List products with filters: category, brand, search, lowStock
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "electronics") {
    return errorResponse("Electronics module is only available for electronics businesses", 403)
  }

  const category = req.nextUrl.searchParams.get("category")
  const brand = req.nextUrl.searchParams.get("brand")
  const search = req.nextUrl.searchParams.get("search")
  const lowStock = req.nextUrl.searchParams.get("lowStock")

  const where: any = { tenantId: ctx.tenant.id }
  if (category) where.category = category
  if (brand) where.brand = brand
  if (lowStock === "true") {
    // stockQuantity at or below reorderLevel = reorder needed
    where.stockQuantity = { lte: db.elecProduct.fields.reorderLevel }
  }
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { brand: { contains: search } },
      { model: { contains: search } },
      { category: { contains: search } },
      { description: { contains: search } },
    ]
  }

  const [products, total, byCategory, byBrand, lowStockCount] = await Promise.all([
    db.elecProduct.findMany({
      where,
      orderBy: [{ category: "asc" }, { brand: "asc" }, { name: "asc" }],
    }),
    db.elecProduct.count({ where }),
    db.elecProduct.groupBy({
      by: ["category"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
    db.elecProduct.groupBy({
      by: ["brand"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
    db.elecProduct.count({
      where: {
        tenantId: ctx.tenant.id,
        stockQuantity: { lte: db.elecProduct.fields.reorderLevel },
      },
    }),
  ])

  return json({
    products,
    total,
    categoryCounts: byCategory.reduce((acc, c) => ({ ...acc, [c.category]: c._count }), {}),
    brandCounts: byBrand.reduce((acc, b) => ({ ...acc, [b.brand]: b._count }), {}),
    lowStockCount,
  })
}

// ─── POST /api/v1/electronics/products ───────────────────────────────────────
const productSchema = z.object({
  name: z.string().min(1, "Product name is required"),
  brand: z.string().min(1, "Brand is required"),
  model: z.string().optional(),
  category: z.string().optional(),
  description: z.string().optional(),
  price: z.number().min(0, "Price must be >= 0"),
  costPrice: z.number().min(0).optional(),
  stockQuantity: z.number().int().min(0).optional(),
  reorderLevel: z.number().int().min(0).optional(),
  isAvailable: z.boolean().optional(),
  warrantyMonths: z.number().int().min(0).max(120).optional(),
  specs: z.string().optional(), // JSON string of {screen, ram, storage, processor, ...}
  imageId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "electronics") {
    return errorResponse("Electronics module is only available for electronics businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = productSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  // Validate specs is parseable JSON if provided
  if (parsed.data.specs) {
    try {
      const obj = JSON.parse(parsed.data.specs)
      if (typeof obj !== "object" || Array.isArray(obj)) throw new Error()
    } catch {
      return errorResponse("specs must be a JSON object string", 422)
    }
  }

  const product = await db.elecProduct.create({
    data: { ...parsed.data, tenantId: ctx.tenant.id },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "elec_product_created",
    properties: { productId: product.id, name: product.name, brand: product.brand },
  })

  return json({ product }, 201)
}
