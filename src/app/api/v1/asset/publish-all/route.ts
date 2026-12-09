import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export const runtime = "nodejs"
export const maxDuration = 60

// ─── POST /api/v1/asset/publish-all ──────────────────────────────────────────
//
// Auto-publishes ALL of the tenant's inventory items as ASSET listings.
// This is the "one-click publish" that lets the kirana owner say "show my
// products on my storefront" without manually importing each one.
//
// For each InventoryItem:
//   1. Check if an AssetListing already exists for (sourceType="inventory_item", sourceId=item.id)
//   2. If not, create one with the item's name, price, description, category
//   3. Set isPublished=true so it shows on the public storefront
//
// Returns { published: N, skipped: M, errors: [...] }

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const tenantId = ctx.tenant.id
  const businessType = ctx.tenant.businessType

  try {
    // Get or create a storefront for this tenant
    let storefront = await db.assetStorefront.findUnique({
      where: { tenantId },
    })
    if (!storefront) {
      const slug = ctx.tenant.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || `store-${Date.now()}`
      storefront = await db.assetStorefront.create({
        data: {
          tenantId,
          name: ctx.tenant.name,
          slug,
          tagline: `${ctx.tenant.name} — Online Store`,
          isPublished: true,
        },
      })
    }

    // Fetch all inventory items for this tenant
    const items = await db.inventoryItem.findMany({
      where: { tenantId, isAvailable: true },
      take: 500,
    })

    // Get existing listings to avoid duplicates
    const existingListings = await db.assetListing.findMany({
      where: {
        tenantId,
        sourceType: "inventory_item",
        sourceId: { in: items.map((i) => i.id) },
      },
      select: { sourceId: true },
    })
    const alreadyImported = new Set(existingListings.map((l) => l.sourceId))

    let published = 0
    let skipped = 0

    for (const item of items) {
      if (alreadyImported.has(item.id)) {
        skipped++
        continue
      }

      try {
        await db.assetListing.create({
          data: {
            tenantId,
            storefrontId: storefront.id,
            title: item.name,
            description: item.description || (item.brand ? `Brand: ${item.brand}` : null),
            category: item.category || "General",
            price: item.unitPrice || item.mrp || 0,
            currency: "INR",
            unit: item.unitOfMeasure,
            images: null, // images can be added later via the asset tab
            sourceType: "inventory_item",
            sourceId: item.id,
            isPublished: true,
            publishedAt: new Date(),
            tags: item.tags,
          },
        })
        published++
      } catch (err) {
        console.error(`[asset/publish-all] Failed to publish ${item.name}:`, err)
      }
    }

    console.log(`[asset/publish-all] Published ${published} items, skipped ${skipped} (already imported) for tenant ${tenantId}`)

    return json({
      success: true,
      published,
      skipped,
      total: items.length,
      storefrontSlug: storefront.slug,
    })
  } catch (err: any) {
    console.error("[asset/publish-all] Error:", err)
    return errorResponse(err?.message || "Failed to publish items", 500)
  }
}
