import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    // Try general PO first
    let po = await (db as any).purchaseOrder?.findFirst({ where: { id: params.id, tenantId: ctx.tenantId } })
    if (po) { await (db as any).purchaseOrder?.update({ where: { id: params.id }, data: { status: "sent" } }); return NextResponse.json({ ok: true, poId: params.id, status: "sent" }) }
    po = await (db as any).restPurchaseOrder?.findFirst({ where: { id: params.id, tenantId: ctx.tenantId } })
    if (po) { await (db as any).restPurchaseOrder?.update({ where: { id: params.id }, data: { status: "sent", sentAt: new Date() } }); return NextResponse.json({ ok: true, poId: params.id, status: "sent" }) }
    po = await (db as any).medPurchaseOrder?.findFirst({ where: { id: params.id, tenantId: ctx.tenantId } })
    if (po) { await (db as any).medPurchaseOrder?.update({ where: { id: params.id }, data: { status: "sent" } }); return NextResponse.json({ ok: true, poId: params.id, status: "sent" }) }
    return NextResponse.json({ error: "PO not found" }, { status: 404 })
  } catch (err: any) { return NextResponse.json({ error: String(err?.message||err).slice(0,200) }, { status: 500 }) }
}
