import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    const tenant = await db.tenant.findUnique({ where: { id: ctx.tenantId }, select: { businessType: true } })
    const { getStockLevels } = await import("@/lib/r4-inventory/vertical-dispatchers")
    const stock = await getStockLevels(ctx.tenantId, tenant?.businessType || "retail")
    return NextResponse.json({ stock, total: stock.length })
  } catch (err: any) { return NextResponse.json({ error: String(err?.message||err).slice(0,200) }, { status: 500 }) }
}
