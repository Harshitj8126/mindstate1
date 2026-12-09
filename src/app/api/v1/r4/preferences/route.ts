import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    const prefs = await db.r4InventoryPreferences.findUnique({ where: { tenantId: ctx.tenantId } })
    return NextResponse.json({ preferences: prefs })
  } catch (err: any) { return NextResponse.json({ error: String(err?.message||err).slice(0,200) }, { status: 500 }) }
}
export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    const body = await req.json().catch(() => ({}))
    const update: any = {}
    if (body.preferredLeadTimeDays !== undefined) update.preferredLeadTimeDays = body.preferredLeadTimeDays
    if (body.preferredReorderBuffer !== undefined) update.preferredReorderBuffer = body.preferredReorderBuffer
    if (body.ignoredDetectors !== undefined) update.ignoredDetectors = JSON.stringify(body.ignoredDetectors)
    const prefs = await db.r4InventoryPreferences.upsert({
      where: { tenantId: ctx.tenantId },
      create: { tenantId: ctx.tenantId, ...update },
      update,
    })
    return NextResponse.json({ ok: true, preferences: prefs })
  } catch (err: any) { return NextResponse.json({ error: String(err?.message||err).slice(0,200) }, { status: 500 }) }
}
