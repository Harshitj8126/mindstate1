import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { issueCredit, listCredits } from "@/lib/admin/billing-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "billing", "read")
  const sp = req.nextUrl.searchParams
  const result = await listCredits({ status: sp.get("status") || undefined }, { limit: Number(sp.get("limit") || 50), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "billing", "write")
  const body = await req.json().catch(() => ({}))
  try { const adj = await issueCredit(ctx, body.subscriptionId, { amount: body.amount, reason: body.reason }); return adminJson({ adjustment: adj }, 201) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
