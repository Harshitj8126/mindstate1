import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { db } from "@/lib/db"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  const notifications = await db.adminNotification.findMany({
    where: { adminUserId: ctx.adminUser.id },
    orderBy: { createdAt: "desc" },
    take: 50,
  })
  return adminJson({ notifications, total: notifications.length })
}
