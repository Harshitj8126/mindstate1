import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"

export const runtime = "nodejs"

// GET /api/v1/r6/invoices/overdue — overdue invoices with detectInvoiceOverduePattern flags

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const { getOverdueInvoices, detectInvoiceOverduePattern, getInvoiceAging } = await import("@/lib/r6-backoffice/invoice-manager")
    const [invoices, patterns, aging] = await Promise.all([
      getOverdueInvoices(ctx.tenantId),
      detectInvoiceOverduePattern(ctx.tenantId),
      getInvoiceAging(ctx.tenantId),
    ])

    return NextResponse.json({
      invoices,
      totalOverdue: invoices.reduce((s, i) => s + i.balanceDue, 0),
      count: invoices.length,
      patterns,
      aging,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
