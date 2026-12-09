import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createVariant, getVariants } from "@/lib/msme-erp/product-variant-service"
export const runtime = "nodejs"

const schema = z.object({
  variantName: z.string(),
  variantSkuCode: z.string().optional(),
  variantBarcode: z.string().optional(),
  attributesJson: z.record(z.any()),
  mrp: z.number().optional(),
  salePrice: z.number().optional(),
  costPrice: z.number().optional(),
  inventoryItemId: z.string().optional(),
  imageId: z.string().optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
})

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id: productId } = await params
  const variants = await getVariants(ctx.tenant.id, productId)
  return json({ variants })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id: productId } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const variant = await createVariant(ctx.tenant.id, { productId, ...parsed.data })
    return json({ variant }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create variant", 422)
  }
}
