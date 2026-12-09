import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/amc-renewal-nudges ─────────────────────────────────
// List AMC renewal nudges. Filter: status, dateRange (dateFrom/dateTo),
// page, pageSize.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1)
  const pageSize = Math.min(Math.max(parseInt(sp.get("pageSize") || "20", 10) || 20, 1), 100)
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")

  const where: any = { tenantId: ctx.tenant.id }
  if (sp.get("status")) where.sendStatus = sp.get("status")!
  if (dateFrom || dateTo) {
    where.scheduledAt = {}
    if (dateFrom) where.scheduledAt.gte = new Date(dateFrom)
    if (dateTo) where.scheduledAt.lte = new Date(dateTo)
  }

  try {
    const [nudges, total] = await Promise.all([
      db.elecAmcRenewalNudge.findMany({
        where,
        orderBy: { scheduledAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      db.elecAmcRenewalNudge.count({ where }),
    ])
    return json({ nudges, total, page, pageSize })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list renewal nudges", 422)
  }
}
