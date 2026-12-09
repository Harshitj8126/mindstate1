import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getTenantFeatureFlags, createTenantFeatureFlagOverride } from "@/lib/admin/tenant-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "feature_flags", "read")
  const { id } = await params
  const flags = await getTenantFeatureFlags(id)
  return adminJson({ flags })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "feature_flags", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const override = await createTenantFeatureFlagOverride(ctx.adminUser.id, id, body.flagSlug, body.enabled, body.reason || "No reason", ctx.ip, ctx.userAgent)
  return adminJson({ override })
}
