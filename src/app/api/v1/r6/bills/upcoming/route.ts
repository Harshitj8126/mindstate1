import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"

export const runtime = "nodejs"

// GET /api/v1/r6/bills/upcoming — upcoming bills (next 7 days) + overdue bills

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const url = new URL(req.url)
    const days = Math.min(parseInt(url.searchParams.get("days") || "7"), 30)

    const { getUpcomingBills, getOverdueBills, prioritizeBillPayments } = await import("@/lib/r6-backoffice/bill-manager")
    const [upcoming, overdue, priorities] = await Promise.all([
      getUpcomingBills(ctx.tenantId, days),
      getOverdueBills(ctx.tenantId),
      prioritizeBillPayments(ctx.tenantId),
    ])

    return NextResponse.json({
      upcoming,
      overdue,
      upcomingCount: upcoming.length,
      overdueCount: overdue.length,
      totalUpcomingAmount: upcoming.reduce((s, b) => s + b.outstandingAmount, 0),
      totalOverdueAmount: overdue.reduce((s, b) => s + b.outstandingAmount, 0),
      priorities,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
