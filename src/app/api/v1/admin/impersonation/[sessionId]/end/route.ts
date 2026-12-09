import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { endImpersonationWithNotification } from "@/lib/admin/impersonation-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "impersonation", "write")
  const { sessionId } = await params
  try { await endImpersonationWithNotification(ctx, sessionId); return adminJson({ success: true }) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
