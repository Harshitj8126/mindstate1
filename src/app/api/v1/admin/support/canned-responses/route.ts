import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getCannedResponses, createCannedResponse } from "@/lib/admin/support-ticket-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "support", "read")
  const sp = req.nextUrl.searchParams
  const responses = await getCannedResponses({ category: sp.get("category") || undefined, search: sp.get("search") || undefined })
  return adminJson({ responses })
}

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "support", "write")
  const body = await req.json().catch(() => ({}))
  const response = await createCannedResponse(body, ctx)
  return adminJson({ response }, 201)
}
