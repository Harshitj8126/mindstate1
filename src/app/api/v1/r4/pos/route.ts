import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    const tenant = await db.tenant.findUnique({ where: { id: ctx.tenantId }, select: { businessType: true } })
    const businessType = tenant?.businessType || "retail"
    let pos: any[] = []
    if (["retail","services","electronics","msme"].includes(businessType)) {
      pos = await (db as any).purchaseOrder?.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { orderDate: "desc" }, take: 50 }) || []
    } else if (businessType === "restaurant") {
      pos = await (db as any).restPurchaseOrder?.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { createdAt: "desc" }, take: 50 }) || []
    } else if (businessType === "medical_store") {
      pos = await (db as any).medPurchaseOrder?.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { orderDate: "desc" }, take: 50 }) || []
    }
    return NextResponse.json({ pos, total: pos.length })
  } catch (err: any) { return NextResponse.json({ error: String(err?.message||err).slice(0,200) }, { status: 500 }) }
}
