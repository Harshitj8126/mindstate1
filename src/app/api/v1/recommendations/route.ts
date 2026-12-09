// Cross-vertical recommendations
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getCrossStoreRecommendations, getSimilarConsumersRecommendations, getCitywideTrending } from "@/lib/cross-vertical-intelligence-service"
export async function GET(req: NextRequest) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const type = sp.get("type") || "cross-store"
  if (type === "cross-store") { const recs = await getCrossStoreRecommendations(consumerId); return json({ recommendations: recs }) }
  if (type === "similar") { const recs = await getSimilarConsumersRecommendations(consumerId); return json({ recommendations: recs }) }
  if (type === "trending") { const recs = await getCitywideTrending(consumerId); return json({ trending: recs }) }
  return errorResponse("Unknown type", 400)
}
