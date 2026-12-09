import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

// POST /api/v1/r7/briefing/generate
//
// Manually trigger the daily briefing. Calls generateDailyBriefing from
// Phase 1B + writes a R7BriefingHistory row.

export const runtime = "nodejs"
export const maxDuration = 60

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const { generateDailyBriefing } = await import("@/lib/r7-assistant/briefing-generator")
    const briefing = await generateDailyBriefing(ctx.tenantId)

    // Write to R7BriefingHistory
    const row = await db.r7BriefingHistory.create({
      data: {
        tenantId: ctx.tenantId,
        briefingDate: new Date(),
        briefingText: briefing.text,
        briefingJson: briefing.json,
        language: "en",
      },
    })

    return NextResponse.json({
      ok: true,
      briefingText: briefing.text,
      briefingId: row.id,
      briefingDate: row.briefingDate,
    })
  } catch (err: any) {
    console.error("[r7/briefing/generate] POST failed:", err?.message || err)
    return NextResponse.json(
      { error: String(err?.message || err).slice(0, 200) },
      { status: 500 },
    )
  }
}
