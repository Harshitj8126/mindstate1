import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/reports/sales-by-product ─────────────────────
// query: topN
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const topN = parseInt(sp.get("topN") || "20", 10) || 20
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  try {
    const where: any = { tenantId: ctx.tenant.id, status: { in: ["sold", "exchanged"] } }
    if (dateFrom || dateTo) {
      where.saleDate = {}
      if (dateFrom) where.saleDate.gte = new Date(dateFrom)
      if (dateTo) where.saleDate.lte = new Date(dateTo)
    }
    const sales = await db.elecSale.findMany({
      where,
      select: {
        salePrice: true,
        product: { select: { id: true, name: true, brand: true, model: true, category: true, costPrice: true } },
      },
    })
    const byProduct = new Map<string, {
      productId: string; productName: string; brand: string; category: string
      revenue: number; units: number; grossMargin: number
    }>()
    for (const s of sales) {
      const p = s.product
      if (!p) continue
      const key = p.id
      const entry = byProduct.get(key) ?? {
        productId: p.id, productName: p.name, brand: p.brand,
        category: p.category || "General", revenue: 0, units: 0, grossMargin: 0,
      }
      entry.revenue += s.salePrice
      entry.units += 1
      entry.grossMargin += s.salePrice - (p.costPrice ?? 0)
      byProduct.set(key, entry)
    }
    const result = Array.from(byProduct.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, topN)
      .map((e) => ({
        ...e,
        revenue: Math.round((e.revenue + Number.EPSILON) * 100) / 100,
        grossMargin: Math.round((e.grossMargin + Number.EPSILON) * 100) / 100,
      }))
    return json({ byProduct: result, topN })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch sales by product", 422)
  }
}
