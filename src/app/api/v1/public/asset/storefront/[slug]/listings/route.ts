import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { errorResponse } from "@/lib/api-helpers"

// ─── GET /api/v1/public/asset/storefront/[slug]/listings ──────────────────────
// Public, no-auth endpoint. Returns all PUBLISHED listings for a published
// storefront (matched by slug → tenantId). Optional filters:
//   ?category=…  — exact category match
//   ?search=…    — case-insensitive LIKE on title + description
//   ?limit=…     — pagination cap (default 100, max 500)
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params
  if (!slug || slug.length < 2 || slug.length > 80) {
    return errorResponse("Storefront not found", 404)
  }

  const storefront = await db.assetStorefront.findUnique({
    where: { slug },
    select: { id: true, tenantId: true, isPublished: true },
  })
  if (!storefront || !storefront.isPublished) {
    return errorResponse("Storefront not found", 404)
  }

  const sp = req.nextUrl.searchParams
  const category = sp.get("category")
  const search = sp.get("search")
  const limitRaw = Number(sp.get("limit") ?? 100)
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 500) : 100

  const where: any = {
    tenantId: storefront.tenantId,
    isPublished: true,
  }
  if (category) where.category = category
  if (search) {
    where.OR = [
      { title: { contains: search } },
      { description: { contains: search } },
    ]
  }

  const listings = await db.assetListing.findMany({
    where,
    orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
    take: limit,
  })

  // ─── Resolve image URLs for each listing ──────────────────────────────
  // For each listing, determine the image URL:
  // 1. If AssetListing.images has URLs → use the first one
  // 2. If the listing is sourced from InventoryItem (sourceType="inventory_item")
  //    → look up InventoryItem.imageUrl as fallback
  // This ensures products published from kirana inventory show their images.
  const inventoryIds = listings
    .filter((l) => l.sourceType === "inventory_item" && l.sourceId)
    .map((l) => l.sourceId!)
  const inventoryItems = inventoryIds.length > 0
    ? await db.inventoryItem.findMany({
        where: { id: { in: inventoryIds } },
        select: { id: true, imageUrl: true },
      })
    : []
  const inventoryImageMap = new Map(inventoryItems.map((i) => [i.id, i.imageUrl]))

  // Strip tenantId/storefrontId/internal fields + add resolved imageUrl
  const publicListings = listings.map((l) => {
    const { tenantId: _t, storefrontId: _s, ...rest } = l

    // Resolve image URL
    let imageUrl: string | null = null
    // Try AssetListing.images (JSON array of URLs)
    if (l.images) {
      try {
        const images = JSON.parse(l.images)
        if (Array.isArray(images) && images.length > 0) {
          imageUrl = images[0]
        }
      } catch {
        // Not JSON — try as comma/newline-separated string
        const first = l.images.split(/[\n,]/)[0]?.trim()
        if (first) imageUrl = first
      }
    }
    // Fallback: InventoryItem.imageUrl
    if (!imageUrl && l.sourceType === "inventory_item" && l.sourceId) {
      imageUrl = inventoryImageMap.get(l.sourceId) || null
    }

    return { ...rest, imageUrl }
  })

  return NextResponse.json(
    { listings: publicListings, total: publicListings.length },
    {
      headers: {
        "Cache-Control": "public, s-maxage=60, stale-while-revalidate=600",
      },
    },
  )
}
