// Tenant refund policies — list + create
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listRefundPolicies, createRefundPolicy } from "@/lib/refund-policy-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const policies = await listRefundPolicies(ctx.tenant.id, {
    isActive: sp.get("isActive") === "true" ? true : sp.get("isActive") === "false" ? false : undefined,
  })
  return json({ policies })
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner" && ctx.user.role !== "admin") {
    return errorResponse("Only owner or admin can create refund policies", 403)
  }
  const body = await req.json().catch(() => ({}))
  try {
    const policy = await createRefundPolicy(ctx.tenant.id, body)
    return json({ policy }, 201)
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}
