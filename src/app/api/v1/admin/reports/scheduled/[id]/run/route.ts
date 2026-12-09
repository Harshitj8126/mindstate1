import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { runScheduledReport } from "@/lib/admin/report-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "reports", "read")
  const { id } = await params
  try { const result = await runScheduledReport(id); return adminJson(result) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
