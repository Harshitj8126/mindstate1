import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export const runtime = "nodejs"
export const maxDuration = 15

// DELETE /api/v1/salon/blocked-slots/[id]
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { id } = await params

  const existing = await db.salonBlockedSlot.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Blocked slot not found", 404)

  await db.salonBlockedSlot.delete({ where: { id } })
  return json({ success: true })
}
