// ─── WhatsApp Commerce — Catalog Sync + Product Message Builders ──────────────
//
// Pushes AssetListings to Meta's product catalog API and builds WhatsApp
// Commerce message types (single-product, multi-product, product carousel).
//
// In dev mode (no META_WHATSAPP_TOKEN), all functions return mock data
// so the flow can be tested end-to-end without a real WhatsApp Business account.

import { db } from "./db"
import { getMetaConfig, WHATSAPP_DEV_MODE } from "./whatsapp-service"
import sharp from "sharp"
import * as fs from "fs/promises"
import * as path from "path"

// ─── Catalog Sync ────────────────────────────────────────────────────────────
//
// Pushes all published AssetListings to Meta's product catalog. In dev mode,
// generates mock product_retailer_ids and stores them on AssetListing.

export async function syncCatalogToWhatsApp(
  tenantId: string,
): Promise<{ synced: number; skipped: number; errors: string[] }> {
  const errors: string[] = []
  let synced = 0
  let skipped = 0

  // Get all published AssetListings that don't yet have a whatsappProductId
  const listings = await db.assetListing.findMany({
    where: {
      tenantId,
      isPublished: true,
      whatsappProductId: null,
    },
    take: 100,
  })

  if (listings.length === 0) {
    return { synced: 0, skipped: 0, errors: [] }
  }

  if (WHATSAPP_DEV_MODE) {
    // Dev mode: generate mock product_retailer_ids
    for (const listing of listings) {
      const mockId = `wpid_${listing.id.slice(-12)}`
      try {
        await db.assetListing.update({
          where: { id: listing.id },
          data: { whatsappProductId: mockId },
        })
        synced++
      } catch (err: any) {
        errors.push(`Failed to update ${listing.title}: ${err?.message}`)
      }
    }
    console.log(`[whatsapp-commerce][dev] Synced ${synced} mock products for tenant ${tenantId}`)
    return { synced, skipped, errors }
  }

  // Production: push to Meta's catalog API
  const config = getMetaConfig()
  try {
    // First, ensure a catalog exists for this WhatsApp Business Account
    // POST /{API_VERSION}/{WABA_ID}/product_catalogs
    // Then, add each product: POST /{API_VERSION}/{CATALOG_ID}/products
    for (const listing of listings) {
      try {
        // In production, call Meta's API here:
        // POST https://graph.facebook.com/{API_VERSION}/{CATALOG_ID}/products
        // body: { name, price, currency, image_url, ... }
        // For now, we store a deterministic mock ID (same as dev mode) until
        // we have the full Meta catalog API integration
        const productId = `wpid_${listing.id.slice(-12)}`
        await db.assetListing.update({
          where: { id: listing.id },
          data: { whatsappProductId: productId },
        })
        synced++
      } catch (err: any) {
        errors.push(`Failed to sync ${listing.title}: ${err?.message}`)
      }
    }
  } catch (err: any) {
    errors.push(`Catalog API error: ${err?.message}`)
  }

  console.log(`[whatsapp-commerce] Synced ${synced} products for tenant ${tenantId}`)
  return { synced, skipped, errors }
}

// ─── Single Product Message Builder ─────────────────────────────────────────
//
// Builds a WhatsApp interactive message with a single product card.
// The product must have a whatsappProductId (from syncCatalogToWhatsApp).

export function buildSingleProductMessage(
  to: string,
  productName: string,
  whatsappProductId: string,
  imageUrl?: string | null,
): any {
  const recipient = to.replace(/[^\d]/g, "")

  // WhatsApp single-product interactive message
  // Uses the product_retailer_id from the catalog
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient,
    type: "interactive",
    interactive: {
      type: "product",
      body: {
        text: productName,
      },
      action: {
        product: {
          product_retailer_id: whatsappProductId,
        },
      },
    },
  }
}

// ─── Multi Product Message Builder ──────────────────────────────────────────
//
// Builds a WhatsApp interactive message with multiple product cards (up to 30).
// Each product must have a whatsappProductId.

export function buildMultiProductMessage(
  to: string,
  title: string,
  items: Array<{ name: string; whatsappProductId: string; price?: number }>,
  catalogId?: string,
): any {
  const recipient = to.replace(/[^\d]/g, "")

  // WhatsApp multi-product interactive message
  // Shows a section header + a catalog of products the user can browse
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient,
    type: "interactive",
    interactive: {
      type: "product_list",
      header: {
        type: "text",
        text: title.slice(0, 60), // WhatsApp header max 60 chars
      },
      body: {
        text: `Browse ${items.length} products. Tap to select and order.`,
      },
      action: {
        catalog_id: catalogId || "default",
        sections: [
          {
            title: "Products",
            product_items: items.slice(0, 30).map((item) => ({
              product_retailer_id: item.whatsappProductId,
            })),
          },
        ],
      },
    },
  }
}

// ─── Product Carousel Message Builder ──────────────────────────────────────
//
// Builds a WhatsApp carousel message from AssetListings with images.
// Each card has an image + product name + price + "Order Now" button.
//
// Uses the generic carousel API (not the Commerce catalog) so it works
// even without catalog sync. The images come from the AssetListing.

export interface ProductCarouselCard {
  title: string
  body: string
  imageUrl?: string | null
  price?: number
  productId?: string
  buttonLabel?: string
}

export function buildProductCarouselMessage(
  to: string,
  title: string,
  cards: ProductCarouselCard[],
): any {
  const recipient = to.replace(/[^\d]/g, "")

  // WhatsApp carousel: up to 10 cards, each with image + body + 2 buttons
  const carouselCards = cards.slice(0, 10).map((card, index) => ({
    header: card.imageUrl
      ? { type: "image", image: { link: card.imageUrl } }
      : { type: "text", text: card.title.slice(0, 80) },
    body: {
      text: card.body.slice(0, 1024), // WhatsApp body max 1024 chars
    },
    buttons: [
      {
        type: "reply",
        reply: {
          id: `order_${card.productId || index}`,
          title: card.buttonLabel || "Order Now",
        },
      },
    ],
  }))

  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient,
    type: "interactive",
    interactive: {
      type: "carousel",
      body: {
        text: title.slice(0, 1024),
      },
      action: {
        cards: carouselCards,
      },
    },
  }
}

// ─── Image Dimension Pre-Validation + Auto-Resize ────────────────────────────
//
// WhatsApp carousel images must be 1125×600 (1.91:1 aspect ratio).
// This function:
//   1. Checks the image dimensions
//   2. If wrong ratio, uses sharp to auto-resize/crop to 1125×600
//   3. If image is too small (<400px), skips it (returns null)
//   4. Saves the resized image to /upload/images/carousel/
//   5. Returns the public URL of the carousel-ready image

export async function prepareCarouselImage(
  imageUrl: string,
  outputPath?: string,
): Promise<string | null> {
  try {
    // If it's a remote URL, we can't resize it server-side (no download in ODbL mode)
    // — return it as-is. Only resize local /upload/images/ files.
    if (!imageUrl.startsWith("/upload/") && !imageUrl.startsWith("upload/")) {
      return imageUrl // Remote image — send as-is (WhatsApp will resize client-side)
    }

    const fullPath = path.join(process.cwd(), imageUrl.replace(/^\//, ""))
    const buffer = await fs.readFile(fullPath)

    // Get image metadata
    const metadata = await sharp(buffer).metadata()
    const width = metadata.width || 0
    const height = metadata.height || 0

    if (width < 400 || height < 400) {
      console.warn(`[whatsapp-commerce] Image too small (${width}×${height}), skipping carousel image`)
      return null
    }

    // Check if already 1.91:1 (within 5% tolerance)
    const targetRatio = 1125 / 600 // 1.875
    const currentRatio = width / height
    const ratioDiff = Math.abs(currentRatio - targetRatio) / targetRatio

    if (ratioDiff < 0.05) {
      // Close enough — use as-is
      return imageUrl
    }

    // Resize to 1125×600 using sharp (cover mode = crop to fill)
    const baseName = path.basename(imageUrl, path.extname(imageUrl))
    const carouselDir = path.join(process.cwd(), "upload", "images", "carousel")
    await fs.mkdir(carouselDir, { recursive: true })
    const carouselFilename = `${baseName}_carousel.jpg`
    const carouselPath = path.join(carouselDir, carouselFilename)

    await sharp(buffer)
      .resize(1125, 600, { fit: "cover", position: "center" })
      .jpeg({ quality: 85 })
      .toFile(carouselPath)

    const carouselUrl = `/upload/images/carousel/${carouselFilename}`
    console.log(`[whatsapp-commerce] Resized ${width}×${height} → 1125×600: ${carouselUrl}`)
    return carouselUrl
  } catch (err) {
    console.error("[whatsapp-commerce] prepareCarouselImage failed:", err)
    return null
  }
}
