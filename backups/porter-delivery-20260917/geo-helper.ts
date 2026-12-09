// ─────────────────────────────────────────────────────────────────────────────
// Geocoding helper — converts a free-text address to lat/lng using the
// OpenStreetMap Nominatim API. Used by the AI when the customer provides a
// delivery address in text form (without coordinates).
// ─────────────────────────────────────────────────────────────────────────────

export interface GeocodeResult {
  lat: number
  lng: number
  displayName: string
  type?: string
  confidence?: number  // 0..1
}

/**
 * Geocode an address using Nominatim (free, no API key).
 * Returns the top match, or null if no match.
 *
 * Rate-limited to 1 req/s per Nominatim usage policy. For production,
 * replace with Google Maps Geocoding API or Porter's own geocoder.
 */
export async function geocodeAddress(address: string, cityHint?: string): Promise<GeocodeResult | null> {
  const q = cityHint ? `${address}, ${cityHint}, India` : `${address}, India`
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=1&countrycodes=in`
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "MindStack-AI/1.0 (delivery-geocoder)",
        "Accept-Language": "en",
      },
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) return null
    const data = await res.json() as any[]
    if (!data || data.length === 0) return null
    const top = data[0]
    return {
      lat: parseFloat(top.lat),
      lng: parseFloat(top.lon),
      displayName: top.display_name,
      type: top.type,
      confidence: top.importance,
    }
  } catch (err: any) {
    console.error("[geocode] failed:", err?.message)
    return null
  }
}

/**
 * Haversine distance (km) between two lat/lng points.
 */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}
