import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"

export const runtime = "nodejs"

// GET /api/v1/r6/compliance/gstr1 — generate + download cross-vertical GSTR-1 report
//
// Query params:
//   - month: 1-12 (default: current month)
//   - year: e.g. 2026 (default: current year)

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const url = new URL(req.url)
    const month = parseInt(url.searchParams.get("month") || String(new Date().getMonth() + 1))
    const year = parseInt(url.searchParams.get("year") || String(new Date().getFullYear()))

    const { generateGstr1Report } = await import("@/lib/r6-backoffice/gst-manager")
    const result = await generateGstr1Report(ctx.tenantId, month, year)

    return NextResponse.json({
      report: result.report,
      json: result.json,
      downloadUrl: `data:application/json;charset=utf-8,${encodeURIComponent(result.json)}`,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
