import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getTechnicianProductivity } from "@/lib/elec-erp/technician-service"
import { db } from "@/lib/db"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/reports/technician-productivity ──────────────
// Aggregated across all technicians for the given dateRange.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  if (!dateFrom || !dateTo) return errorResponse("dateFrom and dateTo are required", 400)
  try {
    const technicians = await db.elecTechnician.findMany({
      where: { tenantId: ctx.tenant.id },
      select: { id: true, name: true, phone: true, isActive: true, rating: true, totalJobsCompleted: true, totalJobsOpen: true },
    })
    const range = { from: new Date(dateFrom), to: new Date(dateTo) }
    const rows = await Promise.all(
      technicians.map(async (t) => {
        const productivity = await getTechnicianProductivity(ctx.tenant.id, t.id, range)
        return { technician: t, productivity }
      }),
    )
    const totals = rows.reduce(
      (acc, r) => {
        acc.jobsCompleted += r.productivity.jobsCompleted
        acc.jobsOpen += r.productivity.jobsOpen
        acc.slaBreachedCount += r.productivity.slaBreachedCount
        acc.avgResponseMins += r.productivity.avgResponseMins
        acc.avgResolutionMins += r.productivity.avgResolutionMins
        return acc
      },
      { jobsCompleted: 0, jobsOpen: 0, slaBreachedCount: 0, avgResponseMins: 0, avgResolutionMins: 0 },
    )
    const n = rows.length || 1
    return json({
      technicians: rows,
      totals: {
        ...totals,
        avgResponseMins: Math.round(totals.avgResponseMins / n),
        avgResolutionMins: Math.round(totals.avgResolutionMins / n),
      },
    })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch technician productivity", 422)
  }
}
