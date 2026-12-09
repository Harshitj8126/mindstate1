import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { z } from "zod"

// ─── GET /api/v1/kirana/products/[id] ─────────────────────────────────────────
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const product = await db.inventoryItem.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      supplier: { select: { id: true, businessName: true, contactNo: true } },
    },
  })
  if (!product) return errorResponse("Product not found", 404)

  const costPrice = product.costPrice ?? 0
  const marginPercent =
    product.unitPrice > 0
      ? Math.round(((product.unitPrice - costPrice) / product.unitPrice) * 1000) / 10
      : 0
  const availableStock = product.quantityInStock - (product.reservedStock ?? 0)

  return json({ product: { ...product, marginPercent, availableStock } })
}

// ─── PUT /api/v1/kirana/products/[id] ─────────────────────────────────────────
// Update product fields. All fields optional; barcode changes are validated for
// tenant-scoped uniqueness.
const updateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  brand: z.string().max(120).nullable().optional(),
  category: z.string().max(80).optional(),
  description: z.string().max(1000).nullable().optional(),
  unitPrice: z.number().nonnegative().optional(),
  mrp: z.number().nonnegative().nullable().optional(),
  costPrice: z.number().nonnegative().nullable().optional(),
  quantityInStock: z.number().optional(),
  unitOfMeasure: z.string().max(40).optional(),
  lowStockThreshold: z.number().nonnegative().optional(),
  reorderLevel: z.number().nonnegative().optional(),
  gstRate: z.number().nonnegative().nullable().optional(),
  hsnCode: z.string().max(20).nullable().optional(),
  barcode: z.string().max(80).nullable().optional(),
  barcodeType: z.string().max(20).nullable().optional(),
  packSize: z.string().max(40).nullable().optional(),
  expiryDate: z.string().datetime().nullable().optional(),
  supplierId: z.string().nullable().optional(),
  imageUrl: z.string().url().nullable().optional(),
  isActive: z.boolean().optional(),
})

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const existing = await db.inventoryItem.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    select: { id: true, barcode: true },
  })
  if (!existing) return errorResponse("Product not found", 404)

  const rawBody = await req.json().catch(() => ({}))
  // Strip null/empty-string values from optional fields (same as POST route)
  const body: Record<string, any> = {}
  for (const [k, v] of Object.entries(rawBody)) {
    if (v !== null && v !== "" && v !== undefined) body[k] = v
  }
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  // Barcode uniqueness check (excluding self)
  if (parsed.data.barcode && parsed.data.barcode !== existing.barcode) {
    const conflict = await db.inventoryItem.findFirst({
      where: {
        tenantId: ctx.tenant.id,
        barcode: parsed.data.barcode,
        id: { not: id },
      },
      select: { id: true },
    })
    if (conflict) {
      return errorResponse(
        `Barcode '${parsed.data.barcode}' is already assigned to another product`,
        409
      )
    }
  }

  const { expiryDate, barcodeType, ...rest } = parsed.data
  const data: Record<string, unknown> = { ...rest }
  if (expiryDate !== undefined) {
    data.expiryDate = expiryDate ? new Date(expiryDate) : null
  }
  if (barcodeType !== undefined) {
    data.barcodeType = barcodeType as "EAN13" | "EAN8" | "UPC" | "CODE128" | "CODE39" | "QR" | "INTERNAL" | null
  }

  const product = await db.inventoryItem.update({
    where: { id },
    data,
  })
  return json({ product })
}
