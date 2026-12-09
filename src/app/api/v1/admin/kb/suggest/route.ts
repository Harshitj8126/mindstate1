import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { suggestArticlesForTicket } from "@/lib/admin/kb-service"

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "kb", "read")
  const body = await req.json().catch(() => ({}))
  const articles = await suggestArticlesForTicket(body.ticketSubject || "", body.ticketBody || "")
  return adminJson({ articles })
}
