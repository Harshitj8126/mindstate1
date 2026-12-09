import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { listTickets, createTicket } from "@/lib/admin/support-ticket-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "support", "read")
  const sp = req.nextUrl.searchParams
  const result = await listTickets({
    status: sp.get("status") || undefined,
    priority: sp.get("priority") || undefined,
    category: sp.get("category") || undefined,
    assignedToId: sp.get("assignedToId") || undefined,
  }, { limit: Number(sp.get("limit") || 50), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "support", "write")
  const body = await req.json().catch(() => ({}))
  const ticket = await createTicket(body, ctx)
  return adminJson({ ticket }, 201)
}
