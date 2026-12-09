import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getScheduledReportDetail, updateScheduledReport, deleteScheduledReport } from "@/lib/admin/report-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "reports", "read")
  const { id } = await params
  const report = await getScheduledReportDetail(id)
  if (!report) return adminErrorResponse("Report not found", 404)
  return adminJson({ report })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "reports", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  await updateScheduledReport(ctx, id, body)
  return adminJson({ success: true })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "reports", "write")
  const { id } = await params
  await deleteScheduledReport(ctx, id)
  return adminJson({ success: true })
}
