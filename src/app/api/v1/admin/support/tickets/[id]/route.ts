import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getTicketDetail } from "@/lib/admin/support-ticket-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "support", "read")
  const { id } = await params
  const ticket = await getTicketDetail(id)
  if (!ticket) return adminErrorResponse("Ticket not found", 404)
  return adminJson({ ticket })
}
