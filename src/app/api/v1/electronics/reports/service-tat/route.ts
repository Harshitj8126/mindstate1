import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/reports/service-tat ─────────────────────────
// Service turnaround time (response + resolution, mins) across completed requests.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  try {
    const where: any = { tenantId: ctx.tenant.id, status: "completed" }
    if (dateFrom || dateTo) {
      where.completedDate = {}
      if (dateFrom) where.completedDate.gte = new Date(dateFrom)
      if (dateTo) where.completedDate.lte = new Date(dateTo)
    }
    const requests = await db.elecServiceRequest.findMany({
      where,
      select: {
        id: true, createdAt: true, completedDate: true, slaBreached: true,
        slaResponseTimeMins: true, slaResolutionTimeMins: true,
      },
    })
    let totalResolutionMins = 0
    let totalResponseMins = 0
    let slaBreached = 0
    let count = 0
    const tatBuckets = { under4h: 0, under24h: 0, under72h: 0, over72h: 0 }
    for (const r of requests) {
      if (!r.completedDate) continue
      const mins = (r.completedDate.getTime() - r.createdAt.getTime()) / 60000
      totalResolutionMins += mins
      count++
      if (r.slaBreached) slaBreached++
      // response time is approximated by SLA setting; we don't have a separate
      // acceptedAt on the service request, so we bucket by total turnaround.
      if (mins <= 240) tatBuckets.under4h++
      else if (mins <= 1440) tatBuckets.under24h++
      else if (mins <= 4320) tatBuckets.under72h++
      else tatBuckets.over72h++
    }
    const avgResolutionMins = count ? Math.round(totalResolutionMins / count) : 0
    const avgResponseMins = 0 // Phase 2: derive from ElecServiceAssignment.acceptedAt − assignedAt
    return json({
      completedCount: count,
      slaBreachedCount: slaBreached,
      slaCompliancePct: count ? Math.round(((count - slaBreached) / count) * 1000) / 10 : 0,
      avgResponseMins,
      avgResolutionMins,
      tatBuckets,
    })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch service TAT", 422)
  }
}
