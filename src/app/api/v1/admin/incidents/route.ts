import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { listIncidents, createIncident } from "@/lib/admin/incident-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "incidents", "read")
  const sp = req.nextUrl.searchParams
  const result = await listIncidents({ status: sp.get("status") || undefined, severity: sp.get("severity") || undefined }, { limit: Number(sp.get("limit") || 50), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "incidents", "write")
  const body = await req.json().catch(() => ({}))
  const incident = await createIncident(ctx, body)
  return adminJson({ incident }, 201)
}
