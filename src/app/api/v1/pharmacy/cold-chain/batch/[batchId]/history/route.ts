import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getTemperatureHistory } from "@/lib/pharmacy-erp/cold-chain-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ batchId: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { batchId } = await params
  const url = new URL(req.url)
  const startDateStr = url.searchParams.get("startDate")
  const endDateStr = url.searchParams.get("endDate")
  const dateRange: any = {}
  if (startDateStr) dateRange.startDate = new Date(startDateStr)
  if (endDateStr) dateRange.endDate = new Date(endDateStr)
  try {
    const history = await getTemperatureHistory(ctx.tenant.id, batchId, Object.keys(dateRange).length ? dateRange : undefined)
    return json({ history })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch history", 422)
  }
}
