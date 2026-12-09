import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { findNearbyStores } from "@/lib/kirana-geo"

// ─── GET /api/v1/discovery/nearby?lat=&lng=&radiusM=500 ───────────────────────
// PUBLIC endpoint — NO AUTH REQUIRED. Used by consumer-side "find a kirana near
// me" features in the bharatshop UI.
//
// Query:
//   lat (required)   — latitude of the search centre (-90..90)
//   lng (required)   — longitude of the search centre (-180..180)
//   radiusM (optional, default 500, max 5000) — search radius in metres
//
// Returns ONLY directory-level fields (no tenantId, no financials):
//   { stores: [{id, name, description, phone, address, city, upiVpa, upiName,
//               latitude, longitude, distanceM}],
//     count, query: {lat, lng, radiusM} }
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams
  const latStr = params.get("lat")
  const lngStr = params.get("lng")

  if (!latStr || !lngStr) {
    return errorResponse("Missing required query params 'lat' and 'lng'", 400)
  }
  const lat = parseFloat(latStr)
  const lng = parseFloat(lngStr)
  if (isNaN(lat) || lat < -90 || lat > 90) {
    return errorResponse("'lat' must be a number between -90 and 90", 422)
  }
  if (isNaN(lng) || lng < -180 || lng > 180) {
    return errorResponse("'lng' must be a number between -180 and 180", 422)
  }

  const radiusM = Math.min(5000, Math.max(1, Number(params.get("radiusM") || 500)))

  try {
    const stores = await findNearbyStores(lat, lng, radiusM)

    // Strip tenantId from the public response (other fields are directory-level)
    const publicStores = stores.map(({ tenantId: _tenantId, ...rest }) => rest)

    return json({
      stores: publicStores,
      count: publicStores.length,
      query: { lat, lng, radiusM },
    })
  } catch (err: any) {
    console.error("[discovery/nearby] failed:", err)
    return errorResponse(err?.message || "Failed to find nearby stores", 500)
  }
}
