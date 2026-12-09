import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { addMessage } from "@/lib/admin/support-ticket-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "support", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const message = await addMessage(id, { ...body, fromAdminId: ctx.adminUser.id }, ctx)
  return adminJson({ message }, 201)
}
