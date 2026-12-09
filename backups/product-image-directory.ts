// ─── Product Image Directory — Multi-Tier Image Resolver ──────────────────────
//
// When a kirana owner adds "Tata Salt 1kg" to inventory, this service
// automatically resolves a matching product image using FREE open-source
// directories. The resolved URL is cached in memory for 24 hours.
//
// Tier 1: Owner-uploaded image (AssetListing.images or InventoryItem.imageUrl)
// Tier 2: Open Food Facts by EAN barcode (direct URL — no caching, ODbL)
// Tier 3: Open Food Facts by product name search (direct URL)
// Tier 4: Unsplash Source API (free, no key, category keywords)
// Tier 5: Category placeholder (frontend handles — returns null)

interface ResolvedImage {
  url: string | null
  source: string // "uploaded" | "open-food-facts" | "unsplash" | "none"
  tier: number // 1-5
}

interface ResolveParams {
  barcode?: string | null
  productName: string
  category?: string | null
  imageUrl?: string | null // existing uploaded image (Tier 1)
}

// ─── In-memory cache (24h TTL) ───────────────────────────────────────────────
interface CacheEntry {
  url: string | null
  source: string
  tier: number
  expiresAt: number
}
const imageCache = new Map<string, CacheEntry>()
const CACHE_TTL_MS = 24 * 60 * 60 * 1000 // 24 hours

function getCached(key: string): CacheEntry | null {
  const entry = imageCache.get(key)
  if (!entry) return null
  if (Date.now() > entry.expiresAt) {
    imageCache.delete(key)
    return null
  }
  return entry
}

function setCached(key: string, value: Omit<CacheEntry, "expiresAt">) {
  imageCache.set(key, { ...value, expiresAt: Date.now() + CACHE_TTL_MS })
}

// ─── Rate limiter for Open Food Facts API ─────────────────────────────────────
let lastOffCallTime = 0
const OFF_RATE_LIMIT_MS = 100 // 100ms between OFF API calls

async function rateLimitDelay() {
  const now = Date.now()
  const elapsed = now - lastOffCallTime
  if (elapsed < OFF_RATE_LIMIT_MS) {
    await new Promise((r) => setTimeout(r, OFF_RATE_LIMIT_MS - elapsed))
  }
  lastOffCallTime = Date.now()
}

// ─── Tier 2: Open Food Facts by EAN barcode ──────────────────────────────────
async function resolveViaOffBarcode(barcode: string): Promise<ResolvedImage | null> {
  if (!barcode || barcode.length < 8) return null
  const cacheKey = `off_barcode:${barcode}`
  const cached = getCached(cacheKey)
  if (cached) return cached

  try {
    await rateLimitDelay()
    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=image_front_url,image_front_small_url,image_url`
    const response = await fetch(url, {
      headers: { "User-Agent": "MindStack-AI/1.0 (kirana-image-resolver)" },
      signal: AbortSignal.timeout(5000),
    })

    if (!response.ok) return null
    const data = await response.json()
    if (data.status !== 1 || !data.product) return null

    const imageUrl = data.product.image_front_url || data.product.image_url || data.product.image_front_small_url
    if (!imageUrl) return null

    const result: ResolvedImage = { url: imageUrl, source: "open-food-facts", tier: 2 }
    setCached(cacheKey, result)
    return result
  } catch (err) {
    console.error("[image-directory] OFF barcode lookup failed:", err)
    return null
  }
}

// ─── Tier 3: Open Food Facts by product name ─────────────────────────────────
async function resolveViaOffName(productName: string): Promise<ResolvedImage | null> {
  if (!productName || productName.length < 3) return null
  const cacheKey = `off_name:${productName.toLowerCase()}`
  const cached = getCached(cacheKey)
  if (cached) return cached

  try {
    await rateLimitDelay()
    // Search for the product name in India-tagged products
    const url = `https://world.openfoodfacts.org/api/v2/search?search_terms=${encodeURIComponent(productName)}&countries_tags=en:india&fields=image_front_url,image_url&page_size=1`
    const response = await fetch(url, {
      headers: { "User-Agent": "MindStack-AI/1.0 (kirana-image-resolver)" },
      signal: AbortSignal.timeout(5000),
    })

    if (!response.ok) return null
    const data = await response.json()
    if (!data.products || data.products.length === 0) return null

    const product = data.products[0]
    const imageUrl = product.image_front_url || product.image_url
    if (!imageUrl) return null

    const result: ResolvedImage = { url: imageUrl, source: "open-food-facts", tier: 3 }
    setCached(cacheKey, result)
    return result
  } catch (err) {
    console.error("[image-directory] OFF name search failed:", err)
    return null
  }
}

// ─── Tier 4: Unsplash Source API ─────────────────────────────────────────────
async function resolveViaUnsplash(productName: string, category?: string | null): Promise<ResolvedImage | null> {
  if (!productName && !category) return null
  const keywords = [category, productName].filter(Boolean).join(",").toLowerCase()
  const cacheKey = `unsplash:${keywords}`
  const cached = getCached(cacheKey)
  if (cached) return cached

  try {
    // Unsplash Source API — free, no key, returns a random matching image
    // We resolve the redirect to get the final image URL
    const sourceUrl = `https://source.unsplash.com/featured/?${encodeURIComponent(keywords)}`
    const response = await fetch(sourceUrl, {
      redirect: "follow",
      signal: AbortSignal.timeout(5000),
    })

    if (!response.ok) return null
    const finalUrl = response.url
    if (!finalUrl || finalUrl.includes("source.unsplash.com")) return null

    const result: ResolvedImage = { url: finalUrl, source: "unsplash", tier: 4 }
    setCached(cacheKey, result)
    return result
  } catch (err) {
    console.error("[image-directory] Unsplash lookup failed:", err)
    return null
  }
}

// ─── Main resolver: walks the tiers in order ─────────────────────────────────
export async function resolveProductImage(params: ResolveParams): Promise<ResolvedImage> {
  const { barcode, productName, category, imageUrl } = params

  // Tier 1: Owner-uploaded image
  if (imageUrl && imageUrl.trim()) {
    return { url: imageUrl.trim(), source: "uploaded", tier: 1 }
  }

  // Tier 2: GS1 India DataKart (canonical 890-prefix source)
  // Returns null if GS1_API_KEY not configured (falls through to OFF)
  if (barcode) {
    try {
      const { lookupByEan } = await import("./gs1-india-client")
      const gs1Result = await lookupByEan(barcode)
      if (gs1Result?.imageUrl) {
        const result: ResolvedImage = { url: gs1Result.imageUrl, source: "gs1-india", tier: 2 }
        setCached(`gs1:${barcode}`, result)
        return result
      }
    } catch {
      // GS1 not configured — fall through
    }
  }

  // Tier 3: Open Food Facts by EAN barcode
  if (barcode) {
    const offBarcodeResult = await resolveViaOffBarcode(barcode)
    if (offBarcodeResult) return offBarcodeResult
  }

  // Tier 4: Open Food Facts by product name
  const offNameResult = await resolveViaOffName(productName)
  if (offNameResult) return offNameResult

  // Tier 5: Unsplash Source API (category keywords)
  const unsplashResult = await resolveViaUnsplash(productName, category)
  if (unsplashResult) return unsplashResult

  // Tier 6: No image found — frontend shows placeholder
  return { url: null, source: "none", tier: 6 }
}

// ─── Clear cache (for testing / manual refresh) ───────────────────────────────
export function clearImageCache() {
  imageCache.clear()
}
