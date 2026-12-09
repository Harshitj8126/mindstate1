import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const updateSchema = z.object({
    scheduledAt: z.string().optional(),
    status: z.enum(["scheduled", "completed", "cancelled", "no-show"]).optional(),
    agentNotes: z.string().optional(),
    customerNotes: z.string().optional(),
    duration: z.number().optional(),
  })
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.crmSiteVisit.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Site visit not found", 404)

  const updateData: any = { ...parsed.data }
  if (parsed.data.scheduledAt) updateData.scheduledAt = new Date(parsed.data.scheduledAt)

  const visit = await db.crmSiteVisit.update({ where: { id }, data: updateData })
  return json({ visit })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const existing = await db.crmSiteVisit.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Site visit not found", 404)

  await db.crmSiteVisit.delete({ where: { id } })
  return json({ success: true })
}
