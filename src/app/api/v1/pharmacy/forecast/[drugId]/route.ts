import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { forecastDemand } from "@/lib/pharmacy-erp/forecast-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ drugId: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { drugId } = await params
  const url = new URL(req.url)
  const months = url.searchParams.get("months") ? parseInt(url.searchParams.get("months")!, 10) : undefined
  try {
    const forecast = await forecastDemand(ctx.tenant.id, drugId, months ? { months } : undefined)
    return json({ forecast })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to forecast demand", 422)
  }
}
