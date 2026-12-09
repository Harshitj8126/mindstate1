import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const [pending, sent, failed, byType] = await Promise.all([
    db.autoServiceReminder.count({ where: { tenantId: ctx.tenant.id, status: "pending" } }),
    db.autoServiceReminder.count({ where: { tenantId: ctx.tenant.id, status: "sent" } }),
    db.autoServiceReminder.count({ where: { tenantId: ctx.tenant.id, status: "failed" } }),
    db.autoServiceReminder.groupBy({ by: ["reminderType"], where: { tenantId: ctx.tenant.id, status: "pending" }, _count: true }),
  ])
  return json({
    pending,
    sent,
    failed,
    byType: byType.reduce((a, t) => ({ ...a, [t.reminderType]: t._count }), {} as Record<string, number>),
  })
}
