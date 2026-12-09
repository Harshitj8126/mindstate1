// src/app/api/v1/admin/tenants/[id]/api-keys/route.ts
// Returns the per-tenant API key summary (keys list, aggregate usage,
// cost, tokens, quota, active alerts, recent calls, breakdowns).

import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getTenantApiKeysSummary } from "@/lib/admin/zai-key-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "api_keys", "read")
  const { id } = await params
  try {
    const summary = await getTenantApiKeysSummary(id)
    return adminJson({ summary })
  } catch (e: any) {
    return adminErrorResponse(e.message, 500)
  }
}
