import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { db } from "@/lib/db"
import { escalateGrievance } from "@/lib/grievance-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "grievances", "read")
  const { id } = await params
  const grievance = await db.grievance.findUnique({ where: { id } })
  if (!grievance) return adminErrorResponse("Grievance not found", 404)
  return adminJson({ grievance })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "grievances", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try { await escalateGrievance(id, body.reason || "Manual escalation by admin"); return adminJson({ ok: true }) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
