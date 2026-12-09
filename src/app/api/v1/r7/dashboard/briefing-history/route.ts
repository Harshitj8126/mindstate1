import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

// GET /api/v1/r7/dashboard/briefing-history
//
// Paginated list of R7BriefingHistory rows (most recent first).
// Supports: ?limit=20&offset=0&from=YYYY-MM-DD&to=YYYY-MM-DD

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const limit = Math.min(100, Math.max(1, parseInt(req.nextUrl.searchParams.get("limit") || "20", 10)))
    const offset = Math.max(0, parseInt(req.nextUrl.searchParams.get("offset") || "0", 10))
    const fromParam = req.nextUrl.searchParams.get("from")
    const toParam = req.nextUrl.searchParams.get("to")

    const where: any = { tenantId: ctx.tenantId }
    if (fromParam || toParam) {
      where.briefingDate = {}
      if (fromParam) where.briefingDate.gte = new Date(fromParam)
      if (toParam) {
        const toDate = new Date(toParam)
        toDate.setDate(toDate.getDate() + 1)  // inclusive
        where.briefingDate.lt = toDate
      }
    }

    const [items, total] = await Promise.all([
      db.r7BriefingHistory.findMany({
        where,
        orderBy: { briefingDate: "desc" },
        take: limit,
        skip: offset,
        select: {
          id: true,
          briefingDate: true,
          briefingText: true,
          language: true,
          acknowledgedAt: true,
          actionCount: true,
        },
      }),
      db.r7BriefingHistory.count({ where }),
    ])

    return NextResponse.json({ items, total, limit, offset })
  } catch (err: any) {
    console.error("[r7/dashboard/briefing-history] GET failed:", err?.message || err)
    return NextResponse.json(
      { error: String(err?.message || err).slice(0, 200) },
      { status: 500 },
    )
  }
}
