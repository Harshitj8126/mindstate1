import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/warranty-lookup-log ────────────────────────────────
// List warranty lookup history. Filter: lookupType, lookupValue, source,
// dateRange (dateFrom/dateTo), page, pageSize.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1)
  const pageSize = Math.min(Math.max(parseInt(sp.get("pageSize") || "20", 10) || 20, 1), 100)
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")

  const where: any = { tenantId: ctx.tenant.id }
  if (sp.get("lookupType")) where.lookupType = sp.get("lookupType")!
  if (sp.get("lookupValue")) where.lookupValue = { contains: sp.get("lookupValue") }
  if (sp.get("source")) where.source = sp.get("source")!
  if (dateFrom || dateTo) {
    where.lookedUpAt = {}
    if (dateFrom) where.lookedUpAt.gte = new Date(dateFrom)
    if (dateTo) where.lookedUpAt.lte = new Date(dateTo)
  }

  try {
    const [logs, total] = await Promise.all([
      db.elecWarrantyLookupLog.findMany({
        where,
        orderBy: { lookedUpAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      db.elecWarrantyLookupLog.count({ where }),
    ])
    return json({ logs, total, page, pageSize })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list warranty lookup logs", 422)
  }
}
