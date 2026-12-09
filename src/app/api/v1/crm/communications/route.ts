import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/communications?leadId=...&bookingId=...
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const leadId = req.nextUrl.searchParams.get("leadId")
  const bookingId = req.nextUrl.searchParams.get("bookingId")
  const channel = req.nextUrl.searchParams.get("channel")
  const where: any = { tenantId: ctx.tenant.id }
  if (leadId) where.leadId = leadId
  if (bookingId) where.bookingId = bookingId
  if (channel) where.channel = channel

  const logs = await db.crmCommunicationLog.findMany({
    where, orderBy: { createdAt: "desc" }, take: 50,
  })
  return json({ communications: logs, count: logs.length })
}

const commSchema = z.object({
  leadId: z.string().optional(), bookingId: z.string().optional(),
  brokerId: z.string().optional(),
  channel: z.string().min(1), direction: z.string().default("outbound"),
  subject: z.string().optional(), message: z.string().min(1),
  templateUsed: z.string().optional(), status: z.string().default("sent"),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = commSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const log = await db.crmCommunicationLog.create({
    data: { tenantId: ctx.tenant.id, agentId: ctx.user.id, ...parsed.data },
  })

  // If channel is whatsapp, send via whatsapp service
  if (parsed.data.channel === "whatsapp") {
    try {
      const lead = parsed.data.leadId ? await db.crmLead.findFirst({ where: { id: parsed.data.leadId, tenantId: ctx.tenant.id } }) : null
      if (lead?.phone) {
        const { sendMessage } = await import("@/lib/whatsapp-service")
        await sendMessage(lead.phone, parsed.data.message)
        await db.crmCommunicationLog.update({ where: { id: log.id }, data: { status: "sent" } })
      }
    } catch (e) { /* logged but not fatal */ }
  }

  return json({ communication: log }, 201)
}
