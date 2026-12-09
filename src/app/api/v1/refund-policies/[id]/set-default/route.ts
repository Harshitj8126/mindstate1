// Set policy as default
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { setDefaultRefundPolicy } from "@/lib/refund-policy-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only owner can set default policy", 403)
  }
  const { id } = await params
  try {
    const policy = await setDefaultRefundPolicy(ctx.tenant.id, id)
    return json({ policy })
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}
