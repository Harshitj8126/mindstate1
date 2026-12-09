import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { db } from "@/lib/db"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "ai_employees", "read")
  // Get last 10 ticks (polling — WebSocket in Phase 4)
  const recentTicks = await db.aiActionLog.findMany({
    orderBy: { createdAt: "desc" },
    take: 10,
    include: { tenant: { select: { name: true } } },
  })
  return adminJson({ ticks: recentTicks })
}
