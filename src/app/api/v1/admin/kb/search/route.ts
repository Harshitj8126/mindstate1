import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { searchArticles } from "@/lib/admin/kb-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "kb", "read")
  const sp = req.nextUrl.searchParams
  const result = await searchArticles(sp.get("q") || "")
  return adminJson(result)
}
