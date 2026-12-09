import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/notifications?type=...&limit=...
// Lists recent notification logs (sent + failed) for the audit trail.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const type = req.nextUrl.searchParams.get("type")
  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") || "50"), 200)

  const where: any = { tenantId: ctx.tenant.id }
  if (type) where.type = type

  const logs = await db.salonNotificationLog.findMany({
    where,
    orderBy: { sentAt: "desc" },
    take: limit,
  })
  return json({ notifications: logs, count: logs.length })
}
