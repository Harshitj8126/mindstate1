import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { renewKey } from "@/lib/admin/zai-key-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "api_keys", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try { await renewKey(ctx, id, new Date(body.newExpiry)); return adminJson({ success: true }) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
