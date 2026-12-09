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
    let grns: any[] = []
    if (["retail","services","electronics","msme"].includes(businessType)) {
      grns = await db.goodsReceivedNote.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { receivedDate: "desc" }, take: 50 }) || []
    } else if (businessType === "restaurant") {
      grns = await (db as any).restGoodsReceiptNote?.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { receivedAt: "desc" }, take: 50 }) || []
    } else if (businessType === "medical_store") {
      grns = await (db as any).medGoodsReceivedNote?.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { receivedDate: "desc" }, take: 50 }) || []
    }
    return NextResponse.json({ grns, total: grns.length })
  } catch (err: any) { return NextResponse.json({ error: String(err?.message||err).slice(0,200) }, { status: 500 }) }
}
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    const body = await req.json().catch(() => ({}))
    const { poId, receivedItems } = body
    const tenant = await db.tenant.findUnique({ where: { id: ctx.tenantId }, select: { businessType: true } })
    const { createGoodsReceivedNoteMulti } = await import("@/lib/r4-inventory/grn-creator")
    const result = await createGoodsReceivedNoteMulti(ctx.tenantId, tenant?.businessType || "retail", poId, receivedItems || [], { createdBy: "dashboard" })
    return NextResponse.json({ ok: true, grnId: result.grnId, stockAdjusted: result.stockAdjusted })
  } catch (err: any) { return NextResponse.json({ error: String(err?.message||err).slice(0,200) }, { status: 500 }) }
}
