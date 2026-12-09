import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getConsumerAuth } from "@/lib/asset-consumer-ai-auth"
import { getConsumerSuggestions } from "@/lib/asset-consumer-ai"
export const runtime = "nodejs"

// ─── GET /api/v1/asset/consumer/ai/suggestions ───────────────────────────────
// Get suggested commands adapted to the consumer's activity + city.
export async function GET(req: NextRequest) {
  const ctx = await getConsumerAuth(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const suggestions = await getConsumerSuggestions(ctx.consumer.id)
    return json({ suggestions })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to get suggestions", 500)
  }
}
