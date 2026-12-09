// ─── GS1 India DataKart Client (Phase 5) ──────────────────────────────────────
//
// GS1 India DataKart is the canonical product data repository for the 890-prefix
// (Indian) barcode range. It holds the official GTIN → product name + brand +
// category + image + MRP mapping.
//
// Access requires a GS1 India Solution Provider agreement (business track).
// Until the partnership is granted, this client returns null — falling through
// to Tier 3 (Open Food Facts) in the image directory.
//
// The interface is ready — just set GS1_API_KEY + GS1_API_BASE_URL env vars
// and the functions will start returning real data from GS1's premium API.

const GS1_API_KEY = process.env.GS1_API_KEY || ""
const GS1_API_BASE_URL = process.env.GS1_API_BASE_URL || "https://api.gs1india.org/datakart/v1"

export interface GS1Product {
  productName: string
  brand: string
  category: string
  imageUrl: string | null
  mrp: number | null
}

// ─── Lookup by EAN-13 barcode ───────────────────────────────────────────────
export async function lookupByEan(ean: string): Promise<GS1Product | null> {
  if (!GS1_API_KEY) {
    // Dev mode — no API key. Return null (falls through to OFF in image directory)
    return null
  }

  try {
    const url = `${GS1_API_BASE_URL}/product/${encodeURIComponent(ean)}`
    const response = await fetch(url, {
      headers: {
        "Authorization": `Bearer ${GS1_API_KEY}`,
        "Accept": "application/json",
      },
      signal: AbortSignal.timeout(5000),
    })

    if (!response.ok) return null
    const data = await response.json()
    if (!data || !data.productName) return null

    return {
      productName: data.productName,
      brand: data.brand || "",
      category: data.category || data.productCategory || "",
      imageUrl: data.imageUrl || data.productImage || null,
      mrp: data.mrp ? parseFloat(data.mrp) : null,
    }
  } catch (err) {
    console.error("[gs1-india] lookupByEan failed:", err)
    return null
  }
}

// ─── Lookup by product name ─────────────────────────────────────────────────
export async function lookupByName(name: string): Promise<GS1Product[]> {
  if (!GS1_API_KEY) {
    return []
  }

  try {
    const url = `${GS1_API_BASE_URL}/search?name=${encodeURIComponent(name)}&limit=10`
    const response = await fetch(url, {
      headers: {
        "Authorization": `Bearer ${GS1_API_KEY}`,
        "Accept": "application/json",
      },
      signal: AbortSignal.timeout(5000),
    })

    if (!response.ok) return []
    const data = await response.json()
    if (!data || !Array.isArray(data.products)) return []

    return data.products.map((p: any) => ({
      productName: p.productName,
      brand: p.brand || "",
      category: p.category || "",
      imageUrl: p.imageUrl || p.productImage || null,
      mrp: p.mrp ? parseFloat(p.mrp) : null,
    }))
  } catch (err) {
    console.error("[gs1-india] lookupByName failed:", err)
    return []
  }
}

export function isGS1Configured(): boolean {
  return !!GS1_API_KEY
}
