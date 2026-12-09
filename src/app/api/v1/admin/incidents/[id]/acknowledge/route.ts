import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { acknowledgeIncident } from "@/lib/admin/incident-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "incidents", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  await acknowledgeIncident(ctx, id, body)
  return adminJson({ success: true })
}
