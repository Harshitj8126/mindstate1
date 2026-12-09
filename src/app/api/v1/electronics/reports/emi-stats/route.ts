import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/reports/emi-stats ───────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  try {
    const where: any = { tenantId: ctx.tenant.id, emiSchemeId: { not: null } }
    if (dateFrom || dateTo) {
      where.saleDate = {}
      if (dateFrom) where.saleDate.gte = new Date(dateFrom)
      if (dateTo) where.saleDate.lte = new Date(dateTo)
    }
    const [sales, totalEmiAgg, schemes] = await Promise.all([
      db.elecSale.findMany({
        where,
        select: {
          id: true, salePrice: true, emiAmountMonthly: true, emiTenureMonths: true,
          emiSchemeId: true, saleDate: true,
          emiScheme: { select: { id: true, partnerName: true, partnerCode: true, isNoCostEmi: true } },
        },
      }),
      db.elecSale.aggregate({
        where,
        _sum: { emiAmountMonthly: true },
        _count: { _all: true },
      }),
      db.elecEmiScheme.count({ where: { tenantId: ctx.tenant.id, isActive: true } }),
    ])
    const byPartner = new Map<string, { partnerCode: string; partnerName: string; count: number; totalMonthlyEmi: number }>()
    for (const s of sales) {
      const code = s.emiScheme?.partnerCode ?? "UNKNOWN"
      const name = s.emiScheme?.partnerName ?? "Unknown"
      const entry = byPartner.get(code) ?? { partnerCode: code, partnerName: name, count: 0, totalMonthlyEmi: 0 }
      entry.count += 1
      entry.totalMonthlyEmi += s.emiAmountMonthly ?? 0
      byPartner.set(code, entry)
    }
    return json({
      totalEmiSales: totalEmiAgg._count._all ?? 0,
      totalMonthlyEmiOutstanding: Math.round((totalEmiAgg._sum.emiAmountMonthly ?? 0) * 100) / 100,
      activeSchemesCount: schemes,
      byPartner: Array.from(byPartner.values()).map((e) => ({
        ...e,
        totalMonthlyEmi: Math.round(e.totalMonthlyEmi * 100) / 100,
      })),
    })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch EMI stats", 422)
  }
}
