import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { enablePerTenant } from "@/lib/admin/feature-flag-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "feature_flags", "write")
  const { slug } = await params
  const body = await req.json().catch(() => ({}))
  try { const result = await enablePerTenant(ctx, slug, body.tenantId, body.enabled, body.reason || "No reason"); return adminJson({ flag: result }) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
