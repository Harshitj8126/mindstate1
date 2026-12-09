import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { syncMenuToAggregator } from "@/lib/restaurant-erp/aggregator-service"
import type { AggregatorPlatform } from "@/lib/restaurant-erp/order-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── POST /api/v1/restaurant/aggregator/menu-sync ────────────────────────────
// Push the restaurant's menu (price + availability) to the aggregator's menu API.
const schema = z.object({
  platform: z.enum(["zomato", "swiggy", "magicpin", "own"]),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant module is only available for restaurant businesses",
      403,
    )
  }

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await syncMenuToAggregator(
    ctx.tenant.id,
    parsed.data.platform as AggregatorPlatform,
  )
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data, 200)
}
