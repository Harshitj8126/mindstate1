import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { Prisma } from "@prisma/client"
import { z } from "zod"

// ─── GET /api/v1/kirana/products?category=&lowStock=&search=&limit= ───────────
// List kirana inventory items. Returns kirana-specific fields + computed
// marginPercent = (unitPrice - costPrice) / unitPrice * 100 (0 if no costPrice).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const category = params.get("category") || undefined
  const lowStock = params.get("lowStock") === "true"
  const search = params.get("search") || undefined
  const limit = Math.min(200, Math.max(1, Number(params.get("limit") || 50)))
  const offset = Math.max(0, Number(params.get("offset") || 0))

  const where: Prisma.InventoryItemWhereInput = { tenantId: ctx.tenant.id, isActive: true }
  if (category) where.category = category
  if (lowStock) {
    where.quantityInStock = { lte: db.inventoryItem.fields.reorderLevel }
  }
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { brand: { contains: search } },
      { skuId: { contains: search } },
      { barcode: { contains: search } },
    ]
  }

  const [products, total] = await Promise.all([
    db.inventoryItem.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      select: {
        id: true,
        skuId: true,
        name: true,
        brand: true,
        category: true,
        description: true,
        unitPrice: true,
        mrp: true,
        costPrice: true,
        quantityInStock: true,
        reservedStock: true,
        unitOfMeasure: true,
        lowStockThreshold: true,
        reorderLevel: true,
        gstRate: true,
        hsnCode: true,
        barcode: true,
        barcodeType: true,
        packSize: true,
        expiryDate: true,
        supplierId: true,
        source: true,
        linkedBillScanId: true,
        imageUrl: true,
        isAvailable: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    db.inventoryItem.count({ where }),
  ])

  const enriched = products.map((p) => {
    const costPrice = p.costPrice ?? 0
    const marginPercent =
      p.unitPrice > 0 ? Math.round(((p.unitPrice - costPrice) / p.unitPrice) * 1000) / 10 : 0
    const availableStock = p.quantityInStock - (p.reservedStock ?? 0)
    return { ...p, marginPercent, availableStock }
  })

  return json({ products: enriched, total, limit, offset })
}

// ─── POST /api/v1/kirana/products ─────────────────────────────────────────────
// Manually add a kirana inventory item. skuId is auto-generated as
// KIR-MAN-{cuid-suffix-6} so manual items are distinguishable from bill-scan
// items (which get slug-based skus).
const createSchema = z.object({
  name: z.string().min(1).max(200),
  brand: z.string().max(120).optional(),
  category: z.string().max(80).default("General"),
  description: z.string().max(1000).optional(),
  unitPrice: z.number().nonnegative(),
  mrp: z.number().nonnegative().optional(),
  costPrice: z.number().nonnegative().optional(),
  quantityInStock: z.number().default(0),
  unitOfMeasure: z.string().default("piece"),
  lowStockThreshold: z.number().nonnegative().default(5),
  reorderLevel: z.number().nonnegative().default(10),
  gstRate: z.number().nonnegative().optional(),
  hsnCode: z.string().max(20).optional(),
  barcode: z.string().max(80).optional(),
  barcodeType: z.string().max(20).optional(),
  packSize: z.string().max(40).optional(),
  expiryDate: z.string().datetime().optional(),
  supplierId: z.string().optional(),
  imageUrl: z.string().url().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const rawBody = await req.json().catch(() => ({}))
  // Strip null/empty-string values from optional fields — the frontend form
  // sends null for empty inputs, but Zod's z.string().optional() rejects null.
  const body: Record<string, any> = {}
  for (const [k, v] of Object.entries(rawBody)) {
    if (v !== null && v !== "" && v !== undefined) body[k] = v
  }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  // Generate skuId = KIR-MAN-{6-char cuid-style suffix}
  const suffix = Math.random().toString(36).slice(2, 8).toUpperCase()
  const skuId = `KIR-MAN-${suffix}`

  // Barcode uniqueness check (tenant-scoped)
  if (parsed.data.barcode) {
    const conflict = await db.inventoryItem.findFirst({
      where: { tenantId: ctx.tenant.id, barcode: parsed.data.barcode },
      select: { id: true },
    })
    if (conflict) {
      return errorResponse(`Barcode '${parsed.data.barcode}' is already assigned to another product`, 409)
    }
  }

  try {
    const product = await db.inventoryItem.create({
      data: {
        tenantId: ctx.tenant.id,
        skuId,
        name: parsed.data.name,
        brand: parsed.data.brand,
        category: parsed.data.category,
        description: parsed.data.description,
        unitPrice: parsed.data.unitPrice,
        mrp: parsed.data.mrp,
        costPrice: parsed.data.costPrice,
        quantityInStock: parsed.data.quantityInStock,
        unitOfMeasure: parsed.data.unitOfMeasure,
        lowStockThreshold: parsed.data.lowStockThreshold,
        reorderLevel: parsed.data.reorderLevel,
        gstRate: parsed.data.gstRate,
        hsnCode: parsed.data.hsnCode,
        barcode: parsed.data.barcode,
        barcodeType: parsed.data.barcodeType as "EAN13" | "EAN8" | "UPC" | "CODE128" | "CODE39" | "QR" | "INTERNAL" | null,
        packSize: parsed.data.packSize,
        expiryDate: parsed.data.expiryDate ? new Date(parsed.data.expiryDate) : null,
        supplierId: parsed.data.supplierId,
        imageUrl: parsed.data.imageUrl,
        source: "manual",
        isAvailable: true,
        isActive: true,
      },
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: { action: "kirana_product_created", productId: product.id, skuId },
    }).catch(() => {})

    // ─── Auto-resolve product image (Phase 1 image directory) ────────────
    // If the product doesn't have an imageUrl (owner didn't upload one),
    // automatically resolve one from the 6-tier image directory:
    //   Tier 1: uploaded (already checked — null)
    //   Tier 2: GS1 India DataKart (by barcode)
    //   Tier 3: Open Food Facts (by barcode)
    //   Tier 4: Open Food Facts (by product name)
    //   Tier 5: Unsplash (by category keywords)
    //   Tier 6: placeholder (null)
    if (!parsed.data.imageUrl) {
      try {
        const { resolveProductImage } = await import("@/lib/product-image-directory")
        const imageResult = await resolveProductImage({
          barcode: parsed.data.barcode || null,
          productName: parsed.data.name,
          category: parsed.data.category || null,
        })

        if (imageResult.url && imageResult.tier < 6) {
          // Save the resolved image URL to the product
          await db.inventoryItem.update({
            where: { id: product.id },
            data: { imageUrl: imageResult.url },
          })
          console.log(`[kirana/products] Auto-resolved image for "${parsed.data.name}": tier ${imageResult.tier} (${imageResult.source})`)
          // Update the returned product with the resolved image
          ;(product as any).imageUrl = imageResult.url
          ;(product as any).imageSource = imageResult.source
          ;(product as any).imageTier = imageResult.tier
        } else {
          console.log(`[kirana/products] No image found for "${parsed.data.name}" (tier ${imageResult.tier})`)
        }
      } catch (imageErr) {
        console.error("[kirana/products] Auto image resolution failed (non-critical):", imageErr)
      }
    }

    return json({ product }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create product", 500)
  }
}
