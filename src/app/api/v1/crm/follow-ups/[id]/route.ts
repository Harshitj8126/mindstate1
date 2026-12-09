import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  scheduledAt: z.string().optional(),
  type: z.enum(["call", "whatsapp", "email", "meeting", "site-visit"]).optional(),
  note: z.string().optional(),
  status: z.enum(["pending", "done", "skipped"]).optional(),
})

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const followUp = await db.crmFollowUp.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: { lead: { select: { id: true, name: true, phone: true, status: true, priority: true } } },
  })
  if (!followUp) return errorResponse("Follow-up not found", 404)
  return json({ followUp })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.crmFollowUp.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Follow-up not found", 404)

  const updateData: any = { ...parsed.data }
  if (parsed.data.scheduledAt) updateData.scheduledAt = new Date(parsed.data.scheduledAt)

  const followUp = await db.crmFollowUp.update({ where: { id }, data: updateData })
  return json({ followUp })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const existing = await db.crmFollowUp.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Follow-up not found", 404)

  await db.crmFollowUp.delete({ where: { id } })
  return json({ success: true })
}
