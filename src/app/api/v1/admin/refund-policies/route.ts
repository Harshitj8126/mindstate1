// Admin refund policies — list + create (all tenants)
import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { db } from "@/lib/db"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "refund_policies", "read")
  const sp = req.nextUrl.searchParams
  const tenantId = sp.get("tenantId") || undefined
  const policies = await db.refundPolicy.findMany({
    where: { tenantId },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    take: Number(sp.get("limit") || 100),
    skip: Number(sp.get("offset") || 0),
  })
  return adminJson({ policies, total: policies.length })
}

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "refund_policies", "write")
  const body = await req.json().catch(() => ({}))
  const { createRefundPolicy } = await import("@/lib/refund-policy-service")
  try {
    const policy = await createRefundPolicy(body.tenantId, body)
    return adminJson({ policy }, 201)
  } catch (e: any) {
    return adminErrorResponse(e.message, 400)
  }
}
