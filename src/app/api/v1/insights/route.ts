import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { generateDailyInsight, listInsightReports } from "@/lib/proactive-ai"

// ─── GET /api/v1/insights?reportType=daily&limit=30 ─────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const reportType = req.nextUrl.searchParams.get("reportType") || undefined
  const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 30)))

  const reports = await listInsightReports(ctx.tenant.id, reportType || undefined, limit)
  return json({ reports, total: reports.length })
}

// ─── POST /api/v1/insights ─ body: { reportType?: "daily"|"weekly"|"monthly" } ─
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const reportType = body.reportType || "daily"
  if (reportType !== "daily") {
    // Currently only daily is implemented in detail — but we accept the flag
    // so the API is forward-compatible with weekly/monthly variants later.
  }

  try {
    const result = await generateDailyInsight(ctx.tenant.id)
    return json({ result }, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to generate insight report", 500)
  }
}
