import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { listScheduledReports, createScheduledReport } from "@/lib/admin/report-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "reports", "read")
  const sp = req.nextUrl.searchParams
  const result = await listScheduledReports({ isActive: sp.get("isActive") === "true" ? true : undefined }, { limit: Number(sp.get("limit") || 50), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "reports", "write")
  const body = await req.json().catch(() => ({}))
  const report = await createScheduledReport(ctx, body)
  return adminJson({ report }, 201)
}
