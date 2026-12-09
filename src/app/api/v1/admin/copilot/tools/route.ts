import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { listTools } from "@/lib/admin/copilot-tool-admin-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "copilot_tools", "read")
  const sp = req.nextUrl.searchParams
  const result = await listTools({
    vertical: sp.get("vertical") || undefined,
    destructive: sp.get("destructive") === "true" ? true : undefined,
    requiresConfirmation: sp.get("requiresConfirmation") === "true" ? true : undefined,
    enabled: sp.get("enabled") === "true" ? true : undefined,
    search: sp.get("search") || undefined,
  }, { limit: Number(sp.get("limit") || 100), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}
