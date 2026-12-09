import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

function safeParse(raw: string | null): any {
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return null }
}

// ─── GET /api/v1/electronics/bulk-whatsapp/history ─────────────────────────────
// List past bulk WhatsApp broadcasts for this tenant. Filter: dateRange
// (dateFrom/dateTo), page, pageSize.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1)
  const pageSize = Math.min(Math.max(parseInt(sp.get("pageSize") || "20", 10) || 20, 1), 100)
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")

  const where: any = { tenantId: ctx.tenant.id, eventType: "bulk_whatsapp_broadcast" }
  if (dateFrom || dateTo) {
    where.createdAt = {}
    if (dateFrom) where.createdAt.gte = new Date(dateFrom)
    if (dateTo) where.createdAt.lte = new Date(dateTo)
  }

  try {
    const [rows, total] = await Promise.all([
      db.analyticsEvent.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      db.analyticsEvent.count({ where }),
    ])
    const broadcasts = rows.map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      properties: safeParse(r.properties),
    }))
    return json({ broadcasts, total, page, pageSize })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list bulk WhatsApp history", 422)
  }
}
