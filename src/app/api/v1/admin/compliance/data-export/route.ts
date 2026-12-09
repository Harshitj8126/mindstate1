import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { processExport } from "@/lib/admin/compliance-service"

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "compliance", "write")
  const body = await req.json().catch(() => ({}))
  try { const result = await processExport(ctx, body.tenantId); return adminJson(result) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
