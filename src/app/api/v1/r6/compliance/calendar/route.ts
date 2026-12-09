import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"

export const runtime = "nodejs"

// GET /api/v1/r6/compliance/calendar — compliance calendar (next 90 days, all 6 sources)

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const url = new URL(req.url)
    const days = Math.min(parseInt(url.searchParams.get("days") || "90"), 180)

    const { getComplianceCalendar } = await import("@/lib/r6-backoffice/compliance-dashboard")
    const calendar = await getComplianceCalendar(ctx.tenantId, days)

    return NextResponse.json({
      calendar: {
        tenantId: calendar.tenantId,
        generatedAt: calendar.generatedAt,
        horizonDays: calendar.horizonDays,
        upcomingDeadlines: calendar.upcomingDeadlines,
        statusByType: calendar.statusByType,
        overdueCount: calendar.overdueCount,
        suggestedNextAction: calendar.suggestedNextAction,
      },
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
