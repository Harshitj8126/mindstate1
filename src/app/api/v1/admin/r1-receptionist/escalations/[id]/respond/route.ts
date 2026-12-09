import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext } from "@/lib/api-helpers"
import { sendMessage } from "@/lib/whatsapp-service"
import { updateTicket } from "@/lib/ticket-service"

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const { response } = await req.json()
  if (!response || typeof response !== "string") {
    return NextResponse.json({ error: "Response is required" }, { status: 400 })
  }
  const escalation = await db.aiEscalationLog.findUnique({ where: { id: params.id } })
  if (!escalation || escalation.tenantId !== ctx.tenantId) {
    return NextResponse.json({ error: "Escalation not found" }, { status: 404 })
  }

  await sendMessage(escalation.customerPhone, response)

  await db.aiEscalationLog.update({
    where: { id: escalation.id },
    data: {
      ownerRespondedAt: new Date(),
      ownerResponse: response,
      status: "resolved",
      resolvedAt: new Date(),
    },
  })

  if (escalation.ticketId) {
    try {
      await updateTicket(
        ctx.tenantId,
        escalation.ticketId,
        { status: "resolved" },
        { userId: ctx.userId || null, userName: "Owner (via dashboard)" },
      )
    } catch (e) {
      console.error("[r1-admin] updateTicket failed:", e)
    }
  }

  return NextResponse.json({ ok: true })
}
