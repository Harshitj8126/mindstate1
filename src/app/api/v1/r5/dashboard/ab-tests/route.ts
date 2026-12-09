import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { analyzeABTestResults } from "@/lib/r5-marketer/ab-test-analyzer"

export const runtime = "nodejs"

// GET /api/v1/r5/dashboard/ab-tests — A/B test results for the dashboard
//
// Query params:
//   - days: 30 (default) — look back N days for A/B test results

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const url = new URL(req.url)
    const days = parseInt(url.searchParams.get("days") || "30")

    const summary = await analyzeABTestResults(ctx.tenantId, days)
    return NextResponse.json({ summary })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
