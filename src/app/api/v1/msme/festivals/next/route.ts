import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getFestivalsInNextDays } from "@/lib/msme-erp/festival-demand-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const days = parseInt(url.searchParams.get("days") || "60", 10)
  try {
    const festivals = await getFestivalsInNextDays(ctx.tenant.id, days)
    return json({ festivals })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch upcoming festivals", 422)
  }
}
