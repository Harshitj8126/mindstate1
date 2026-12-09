// src/app/api/v1/admin/team/[id]/activity/route.ts
// GET — return the last 50 audit log entries by this admin user.

import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { db } from "@/lib/db"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "team", "read")

  const { id } = await params
  const rows = await db.adminAuditLog.findMany({
    where: { adminUserId: id },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      actionType: true,
      targetType: true,
      targetId: true,
      reason: true,
      ip: true,
      createdAt: true,
    },
  })

  return adminJson({ rows, total: rows.length })
}
