import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

// GET /api/v1/r7/briefing
//
// Get the latest briefing (or a specific date via ?date=YYYY-MM-DD).
// Returns the briefing text + metadata.

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const dateParam = req.nextUrl.searchParams.get("date")
    let briefing: any = null

    if (dateParam) {
      // Specific date — find the briefing for that date
      const dayStart = new Date(dateParam)
      const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000)
      briefing = await db.r7BriefingHistory.findFirst({
        where: {
          tenantId: ctx.tenantId,
          briefingDate: { gte: dayStart, lt: dayEnd },
        },
        orderBy: { briefingDate: "desc" },
      })
    } else {
      // Latest briefing
      briefing = await db.r7BriefingHistory.findFirst({
        where: { tenantId: ctx.tenantId },
        orderBy: { briefingDate: "desc" },
      })
    }

    if (!briefing) {
      return NextResponse.json({ error: "No briefing found" }, { status: 404 })
    }

    return NextResponse.json({
      briefingText: briefing.briefingText,
      briefingDate: briefing.briefingDate,
      language: briefing.language,
      acknowledgedAt: briefing.acknowledgedAt,
      actionCount: briefing.actionCount,
    })
  } catch (err: any) {
    console.error("[r7/briefing] GET failed:", err?.message || err)
    return NextResponse.json(
      { error: String(err?.message || err).slice(0, 200) },
      { status: 500 },
    )
  }
}
