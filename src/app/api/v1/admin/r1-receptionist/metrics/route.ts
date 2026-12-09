import { NextResponse } from "next/server"
import { getR1Metrics } from "@/lib/admin/r1-receptionist-metrics"
import { getAuthContext } from "@/lib/api-helpers"

export async function GET(req: Request) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const url = new URL(req.url)
  const days = parseInt(url.searchParams.get("days") || "7")
  const to = new Date()
  const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000)
  const metrics = await getR1Metrics(ctx.tenantId, { from, to })
  return NextResponse.json({ metrics, range: { from: from.toISOString(), to: to.toISOString(), days } })
}
