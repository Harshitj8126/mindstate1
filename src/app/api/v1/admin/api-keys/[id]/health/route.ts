import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { db } from "@/lib/db"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "api_keys", "read")
  const { id } = await params
  const sp = req.nextUrl.searchParams
  const health = await db.zaiApiKeyHealth.findMany({ where: { apiKeyId: id, snapshotAt: { gte: sp.get("fromDate") ? new Date(sp.get("fromDate")!) : new Date(Date.now() - 24 * 60 * 60 * 1000) } }, orderBy: { snapshotAt: "desc" }, take: 100 })
  return adminJson({ health })
}
