import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import {
  validateBarcode,
  generateInternalBarcode,
  checkBarcodeConflict,
} from "@/lib/kirana-barcode"
import { z } from "zod"

// ─── POST /api/v1/kirana/barcode/generate ─────────────────────────────────────
// Validate or generate a barcode for a product.
//
// Body: { productId, type?, barcode? }
//   - If `barcode` is provided, validate it against `type` (default INTERNAL).
//     Return 422 if invalid; return 409 if already in use by another product.
//     Otherwise attach the barcode to the product.
//   - If `barcode` is omitted, generate a new INTERNAL barcode
//     (INT-{10 alphanumerics}) and attach it to the product.
const BARCODE_TYPES = ["EAN13", "EAN8", "UPC", "CODE128", "CODE39", "QR", "INTERNAL"] as const

const schema = z.object({
  productId: z.string().min(1),
  type: z.enum(BARCODE_TYPES).default("INTERNAL"),
  barcode: z.string().max(80).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const product = await db.inventoryItem.findFirst({
    where: { id: parsed.data.productId, tenantId: ctx.tenant.id },
    select: { id: true, name: true, barcode: true },
  })
  if (!product) return errorResponse("Product not found", 404)

  let finalBarcode: string
  let generated = false

  if (parsed.data.barcode) {
    // Validate the provided barcode against the declared type
    if (!validateBarcode(parsed.data.barcode, parsed.data.type)) {
      return errorResponse(
        `Barcode '${parsed.data.barcode}' is not valid for type '${parsed.data.type}'`,
        422
      )
    }
    // Conflict check (excluding self)
    const conflict = await checkBarcodeConflict(ctx.tenant.id, parsed.data.barcode, product.id)
    if (conflict) {
      return errorResponse(
        `Barcode '${parsed.data.barcode}' is already assigned to another product`,
        409
      )
    }
    finalBarcode = parsed.data.barcode
  } else {
    // Generate a new INTERNAL barcode
    finalBarcode = await generateInternalBarcode(ctx.tenant.id)
    generated = true
  }

  const updated = await db.inventoryItem.update({
    where: { id: product.id },
    data: { barcode: finalBarcode, barcodeType: parsed.data.type },
    select: { id: true, name: true, barcode: true, barcodeType: true },
  })

  return json({ product: updated, barcode: finalBarcode, generated })
}
