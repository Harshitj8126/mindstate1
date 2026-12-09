import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/voice-bill ─────────────────────────────────────────
// List voice bill rows. Filter: status, dateRange (dateFrom/dateTo), page,
// pageSize.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1)
  const pageSize = Math.min(Math.max(parseInt(sp.get("pageSize") || "20", 10) || 20, 1), 100)
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")

  const where: any = { tenantId: ctx.tenant.id }
  if (sp.get("status")) where.status = sp.get("status")!
  if (dateFrom || dateTo) {
    where.processedAt = {}
    if (dateFrom) where.processedAt.gte = new Date(dateFrom)
    if (dateTo) where.processedAt.lte = new Date(dateTo)
  }

  try {
    const [voiceBills, total] = await Promise.all([
      db.elecAiVoiceBill.findMany({
        where,
        orderBy: { processedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      db.elecAiVoiceBill.count({ where }),
    ])
    return json({ voiceBills, total, page, pageSize })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list voice bills", 422)
  }
}
