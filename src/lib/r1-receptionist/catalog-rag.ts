// src/lib/r1-receptionist/catalog-rag.ts
//
// R1 Receptionist — Phase 1B: product catalog RAG.
//
// When a customer asks "do you have jeera rice?" or "what's the price of
// toor dal?", R1 searches the tenant's AssetListings for matches. The
// search uses fuzzy matching on title + tags + category + description.
// Matches are formatted as a RichResponse with a `product_card` block
// (single match) or a `carousel` block (multiple matches) + an
// "Add to Cart" CTA (action: `add_to_cart:<listingId>` — wired in Phase 3).
//
// This is a SEPARATE code path from the RAG retrieval (which searches the
// knowledge base). The catalog search is used to FORMAT the response
// (product_card), not to AUGMENT the LLM context. Phase 6 may revisit
// this — for Phase 1B, keep them separate.
//
// Backward-compat: the FAQ handler (handleFaq in conversation-manager.ts)
// calls searchCatalog for every FAQ message. If the catalog is empty OR
// the message doesn't match any product, searchCatalog returns [] and
// handleFaq falls through to ragQuery's normal response.

import { db } from "@/lib/db"
import type { RichResponse } from "@/lib/rich-response"

export interface CatalogMatch {
  listingId: string
  title: string
  description?: string
  category?: string
  price: number // current selling price (or price if no sellingPrice)
  mrp?: number // original MRP (for strikethrough)
  discountPct?: number
  unit?: string
  images?: string[]
  inStock: boolean
  quantityInStock?: number
  storefrontId?: string
  matchScore: number // 0.0 - 1.0 (fuzzy match confidence)
}

/**
 * Search the tenant's AssetListings for products matching the query.
 * Uses fuzzy matching on title + tags + category + description.
 * Returns up to `limit` matches, sorted by matchScore descending.
 *
 * AssetListing.tags is a String? (JSON array as string, not a Prisma native
 * array). We JSON.parse it to get the array. Same for images.
 */
export async function searchCatalog(params: {
  tenantId: string
  query: string
  limit?: number
  includeUnpublished?: boolean // default false
}): Promise<CatalogMatch[]> {
  const limit = params.limit ?? 5
  const normalizedQuery = params.query.toLowerCase().trim()

  if (!normalizedQuery) return []

  // Get all published listings for this tenant (or all if includeUnpublished)
  const listings = await db.assetListing.findMany({
    where: {
      tenantId: params.tenantId,
      ...(params.includeUnpublished ? {} : { isPublished: true }),
    },
    select: {
      id: true,
      title: true,
      description: true,
      category: true,
      price: true,
      sellingPrice: true,
      mrp: true,
      discountPct: true,
      unit: true,
      images: true,
      quantityInStock: true,
      storefrontId: true,
      tags: true,
    },
  })

  if (listings.length === 0) return []

  // Score each listing by fuzzy match against the query
  const scored = listings.map((l) => {
    const titleLower = l.title.toLowerCase()
    const tagsArr = safeParseStringArray(l.tags).map((t) => t.toLowerCase())
    const tagsLower = tagsArr
    const categoryLower = l.category?.toLowerCase() || ""
    const descriptionLower = l.description?.toLowerCase() || ""

    // Scoring tiers:
    //   Exact title match           → 1.0
    //   Title contains query         → 0.9
    //   Tag contains query          → 0.8
    //   Category contains query     → 0.7
    //   Description contains query  → 0.5
    //   Token overlap               → 0.3-0.6
    //   No match                    → 0
    let score = 0
    if (titleLower === normalizedQuery) {
      score = 1.0
    } else if (titleLower.includes(normalizedQuery)) {
      score = 0.9
    } else if (tagsLower.some((t) => t.includes(normalizedQuery) || normalizedQuery.includes(t))) {
      score = 0.8
    } else if (categoryLower.includes(normalizedQuery)) {
      score = 0.7
    } else if (descriptionLower.includes(normalizedQuery)) {
      score = 0.5
    } else {
      // Token overlap — split query into words, count how many appear in
      // the title / tags / category tokens.
      const queryTokens = normalizedQuery.split(/\s+/).filter((t) => t.length > 2)
      const listingTokens = new Set<string>([
        ...titleLower.split(/\s+/),
        ...tagsLower, // already lowercased
        ...categoryLower.split(/\s+/),
      ])
      const overlap = queryTokens.filter((t) => listingTokens.has(t)).length
      if (queryTokens.length > 0) {
        score = 0.3 + 0.3 * (overlap / queryTokens.length)
      }
    }

    const sellingPrice = (l.sellingPrice ?? 0) > 0 ? l.sellingPrice : l.price
    return {
      listingId: l.id,
      title: l.title,
      description: l.description || undefined,
      category: l.category || undefined,
      price: sellingPrice,
      mrp: l.mrp || undefined,
      discountPct: l.discountPct || undefined,
      unit: l.unit || undefined,
      images: safeParseStringArray(l.images),
      inStock: (l.quantityInStock ?? 0) > 0,
      quantityInStock: l.quantityInStock ?? undefined,
      storefrontId: l.storefrontId || undefined,
      matchScore: score,
    }
  })

  // Filter out low-confidence matches (< 0.3) and return top N
  return scored
    .filter((s) => s.matchScore >= 0.3)
    .sort((a, b) => b.matchScore - a.matchScore)
    .slice(0, limit)
}

/**
 * Format a CatalogMatch as a RichResponse with a `product_card` block +
 * an "Add to Cart" CTA.
 *
 * Used by the FAQ handler when RAG retrieved a single product listing
 * (or when RAG confidence is low but the catalog has a high-confidence
 * match — Phase 1B's "prefer catalog over fallback" branch).
 *
 * Note: RichBlock.product_card.price is a string (per rich-response.ts).
 */
export function formatProductCardAsRichResponse(
  match: CatalogMatch,
  businessName: string,
): RichResponse {
  const priceText =
    match.mrp && match.mrp > match.price
      ? `₹${match.price}${match.unit ? `/${match.unit}` : ""} (was ₹${match.mrp})`
      : `₹${match.price}${match.unit ? `/${match.unit}` : ""}`
  const stockText = match.inStock
    ? match.quantityInStock
      ? `${match.quantityInStock} in stock`
      : "In stock"
    : "Out of stock"

  return {
    text: `${match.title} — ${priceText}. ${stockText}.`,
    rich: [
      {
        type: "product_card",
        name: match.title,
        price: `₹${match.price}`,
        image: match.images?.[0],
        description: match.description?.slice(0, 200),
        inStock: match.inStock,
      },
    ],
    suggestions: ["Add to cart", "View details"],
    cta: {
      label: "Add to Cart",
      action: `add_to_cart:${match.listingId}`,
    },
  }
}

/**
 * Format multiple CatalogMatches as a RichResponse with a `carousel` block.
 *
 * Used when the customer asks a broad question like "show me rice
 * products" and there are multiple matches. Each carousel card has its
 * own "Add to Cart" button.
 *
 * Note: CarouselItem.subtitle is a short one-liner (price + stock status).
 */
export function formatProductCarouselAsRichResponse(
  matches: CatalogMatch[],
  businessName: string,
): RichResponse {
  return {
    text: `I found ${matches.length} products matching your search:`,
    rich: [
      {
        type: "carousel",
        title: `Products from ${businessName}`,
        items: matches.map((m) => ({
          title: m.title,
          subtitle: `₹${m.price}${m.unit ? `/${m.unit}` : ""} • ${m.inStock ? "In stock" : "Out of stock"}`,
          image: m.images?.[0],
          button: {
            label: "Add to Cart",
            action: `add_to_cart:${m.listingId}`,
          },
        })),
      },
    ],
    suggestions: matches
      .slice(0, 3)
      .map((m) => `Add ${m.title} to cart`),
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Safely parse a JSON-encoded string array from a Prisma String? column
// (AssetListing.tags + AssetListing.images are both String? with JSON content).
// Returns [] for null / undefined / unparseable values.
function safeParseStringArray(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return parsed.filter((x) => typeof x === "string")
    }
  } catch {
    // not valid JSON — fall through
  }
  return []
}
