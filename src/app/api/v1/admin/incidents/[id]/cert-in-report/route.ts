import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { generateCertInReport } from "@/lib/admin/incident-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "incidents", "write")
  const { id } = await params
  try { const result = await generateCertInReport(ctx, id); return adminJson(result) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
