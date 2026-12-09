import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getActiveFestivalAlerts } from "@/lib/msme-erp/festival-demand-service"
export const runtime = "nodejs"

// Simplified: returns active alerts for the given festival name (ignored in
// current implementation; reserved for per-festival alert filtering).
export async function GET(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { name } = await params
  try {
    const alerts = await getActiveFestivalAlerts(ctx.tenant.id)
    const filtered = alerts.filter((a: any) => a.name.toLowerCase() === decodeURIComponent(name).toLowerCase())
    return json({ alerts: filtered.length > 0 ? filtered : alerts, festivalName: name })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch festival alerts", 422)
  }
}
