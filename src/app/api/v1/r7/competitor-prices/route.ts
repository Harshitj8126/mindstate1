import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

// GET /api/v1/r7/competitor-prices
//
// List competitor price snapshots for the tenant. Supports pagination:
//   - ?limit=20 (default 20, max 100)
//   - ?offset=0

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const limit = Math.min(100, Math.max(1, parseInt(req.nextUrl.searchParams.get("limit") || "20", 10)))
    const offset = Math.max(0, parseInt(req.nextUrl.searchParams.get("offset") || "0", 10))

    const [items, total] = await Promise.all([
      db.r7CompetitorPrice.findMany({
        where: { tenantId: ctx.tenantId },
        orderBy: { createdAt: "desc" },
        take: limit,
        skip: offset,
      }),
      db.r7CompetitorPrice.count({ where: { tenantId: ctx.tenantId } }),
    ])

    return NextResponse.json({ items, total, limit, offset })
  } catch (err: any) {
    console.error("[r7/competitor-prices] GET failed:", err?.message || err)
    return NextResponse.json(
      { error: String(err?.message || err).slice(0, 200) },
      { status: 500 },
    )
  }
}
