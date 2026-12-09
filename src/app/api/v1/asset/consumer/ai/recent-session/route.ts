import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getConsumerAuth } from "@/lib/asset-consumer-ai-auth"
import { getMostRecentSession } from "@/lib/asset-consumer-ai"
export const runtime = "nodejs"

// ─── GET /api/v1/asset/consumer/ai/recent-session ──────────────────────────
// Feature 4: Get the consumer's most recent AI session for auto-resume on app reopen.
export async function GET(req: NextRequest) {
  const ctx = await getConsumerAuth(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const session = await getMostRecentSession(ctx.consumer.id)
    return json({ session })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to get recent session", 500)
  }
}
