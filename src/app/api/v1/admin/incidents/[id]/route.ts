import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getIncidentDetail } from "@/lib/admin/incident-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "incidents", "read")
  const { id } = await params
  const incident = await getIncidentDetail(id)
  if (!incident) return adminErrorResponse("Incident not found", 404)
  return adminJson({ incident })
}
