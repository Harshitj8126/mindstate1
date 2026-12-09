import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { id } = await params

  const existing = await db.salonWorkSchedule.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Schedule not found", 404)

  await db.salonWorkSchedule.delete({ where: { id } })
  return json({ success: true })
}
