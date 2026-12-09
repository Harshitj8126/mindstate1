import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"

export const runtime = "nodejs"

// GET /api/v1/r6/dashboard/cash-flow — 7/14/30-day forecast + debtor aging + creditor aging

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const { getUnifiedCashFlowForecast } = await import("@/lib/r6-backoffice/cash-flow-monitor")
    const { getInvoiceAging } = await import("@/lib/r6-backoffice/invoice-manager")
    const { getOverdueBills } = await import("@/lib/r6-backoffice/bill-manager")

    const [forecast, invoiceAging, overdueBills] = await Promise.all([
      getUnifiedCashFlowForecast(ctx.tenantId, 30).catch(() => null),
      getInvoiceAging(ctx.tenantId).catch(() => null),
      getOverdueBills(ctx.tenantId).catch(() => []),
    ])

    // Creditor aging (from overdue bills)
    const creditorAging = { "0-30": 0, "31-60": 0, "61-90": 0, "90+": 0 }
    for (const bill of overdueBills) {
      if (bill.daysOverdue <= 30) creditorAging["0-30"] += bill.outstandingAmount
      else if (bill.daysOverdue <= 60) creditorAging["31-60"] += bill.outstandingAmount
      else if (bill.daysOverdue <= 90) creditorAging["61-90"] += bill.outstandingAmount
      else creditorAging["90+"] += bill.outstandingAmount
    }

    return NextResponse.json({
      forecast: forecast ? {
        next7Days: forecast.next7Days,
        next30Days: forecast.next30Days,
        divergencePct: forecast.divergencePct,
        anomalyWarning: forecast.anomalyWarning,
        sources: forecast.sources,
      } : null,
      debtorAging: invoiceAging?.buckets || { "0-30": 0, "31-60": 0, "61-90": 0, "90+": 0 },
      totalOverdueInvoices: invoiceAging?.totalOverdue || 0,
      creditorAging,
      totalOverdueBills: overdueBills.reduce((s, b) => s + b.outstandingAmount, 0),
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
