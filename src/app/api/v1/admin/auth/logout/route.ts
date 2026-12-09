import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { revokeAllAdminSessions } from "@/lib/admin/auth-service"

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  await revokeAllAdminSessions(ctx.adminUser.id)
  return adminJson({ success: true })
}
