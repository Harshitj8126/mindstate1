import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getUpcomingCharges } from "@/lib/msme-erp/upi-autopay-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const days = parseInt(url.searchParams.get("days") || "7", 10)
  try {
    const upcoming = await getUpcomingCharges(ctx.tenant.id, days)
    return json({ upcoming })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch upcoming charges", 422)
  }
}
