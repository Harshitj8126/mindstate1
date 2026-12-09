import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    const po = await (db as any).purchaseOrder?.findFirst({ where: { id: params.id, tenantId: ctx.tenantId } })
    if (po) return NextResponse.json({ po })
    const restPo = await (db as any).restPurchaseOrder?.findFirst({ where: { id: params.id, tenantId: ctx.tenantId } })
    if (restPo) return NextResponse.json({ po: restPo })
    const medPo = await (db as any).medPurchaseOrder?.findFirst({ where: { id: params.id, tenantId: ctx.tenantId } })
    if (medPo) return NextResponse.json({ po: medPo })
    return NextResponse.json({ error: "PO not found" }, { status: 404 })
  } catch (err: any) { return NextResponse.json({ error: String(err?.message||err).slice(0,200) }, { status: 500 }) }
}
