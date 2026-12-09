import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

// GET /api/v1/r7/dashboard/action-log
//
// Paginated list of AiActionLog rows where roleId="R7".
// Supports: ?limit=20&offset=0&actionType=proactive_alert

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const limit = Math.min(100, Math.max(1, parseInt(req.nextUrl.searchParams.get("limit") || "20", 10)))
    const offset = Math.max(0, parseInt(req.nextUrl.searchParams.get("offset") || "0", 10))
    const actionType = req.nextUrl.searchParams.get("actionType")

    const where: any = { tenantId: ctx.tenantId, roleId: "R7" }
    if (actionType) where.actionType = actionType

    const [items, total] = await Promise.all([
      db.aiActionLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: limit,
        skip: offset,
        select: {
          id: true,
          actionType: true,
          behaviorMode: true,
          reasoningTrace: true,
          result: true,
          createdAt: true,
        },
      }),
      db.aiActionLog.count({ where }),
    ])

    return NextResponse.json({ items, total, limit, offset })
  } catch (err: any) {
    console.error("[r7/dashboard/action-log] GET failed:", err?.message || err)
    return NextResponse.json(
      { error: String(err?.message || err).slice(0, 200) },
      { status: 500 },
    )
  }
}
