import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, errorResponse } from "@/lib/api-helpers"
import { resolveProductImage } from "@/lib/product-image-directory"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/kirana/products/[id]/resolve-image ─────────────────────────
// Resolves a product image using the multi-tier image directory.
// Called by the kirana inventory tab when a product is viewed.
// Returns { url, source, tier } — the frontend shows a preview + "Upload your own" button.

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const { id } = await params

  // Fetch the product
  const product = await db.inventoryItem.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    select: {
      id: true,
      name: true,
      category: true,
      barcode: true,
      imageUrl: true,
    },
  })

  if (!product) return errorResponse("Product not found", 404)

  // Resolve the image via the multi-tier directory
  const result = await resolveProductImage({
    barcode: product.barcode,
    productName: product.name,
    category: product.category,
    imageUrl: product.imageUrl,
  })

  // If we resolved an image from a non-uploaded source (Tier 2-4),
  // save it to the product's imageUrl so it persists + doesn't need re-resolving
  if (result.url && result.tier > 1 && result.tier < 5) {
    try {
      await db.inventoryItem.update({
        where: { id: product.id },
        data: { imageUrl: result.url },
      })
    } catch (err) {
      // Non-critical — the response still returns the resolved URL
      console.error("[resolve-image] Failed to save resolved URL:", err)
    }
  }

  return NextResponse.json({
    url: result.url,
    source: result.source,
    tier: result.tier,
    productId: product.id,
  })
}
