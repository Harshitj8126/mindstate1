// Admin settlement detail
import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { db } from "@/lib/db"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "marketplace_orders", "read")
  const { id } = await params
  const run = await db.settlementRun.findUnique({ where: { id }, include: { items: true, tenant: { select: { name: true } } } })
  if (!run) return adminErrorResponse("Settlement run not found", 404)
  return adminJson({ run })
}
