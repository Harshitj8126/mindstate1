import { NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { rejectProactiveAction } from "@/lib/ai-employee-proactive-service"

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const { reason } = await req.json().catch(() => ({}))
  try {
    await rejectProactiveAction(ctx.tenantId, params.id, ctx.userId || "admin", reason || "Rejected via admin UI")
    return NextResponse.json({ ok: true })
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message || e) }, { status: 500 })
  }
}
