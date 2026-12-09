import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getScholarship, updateScholarship, revokeScholarship, checkRenewalEligibility } from "@/lib/coaching-erp/scholarship-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  const s = await getScholarship(ctx.tenant.id, id)
  if (!s) return errorResponse("Scholarship not found", 404)
  return json({ scholarship: s })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  const action = req.nextUrl.searchParams.get("action")
  const body = await req.json().catch(() => ({}))
  try {
    if (action === "revoke") {
      const updated = await revokeScholarship(ctx.tenant.id, id, body.reason)
      return json({ scholarship: updated })
    }
    if (action === "check-eligibility") {
      const result = await checkRenewalEligibility(ctx.tenant.id, id)
      return json(result)
    }
    const updated = await updateScholarship(ctx.tenant.id, id, body)
    return json({ scholarship: updated })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to update scholarship", 400)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  try {
    const result = await revokeScholarship(ctx.tenant.id, id, "revoked via DELETE endpoint")
    return json({ scholarship: result })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to revoke scholarship", 400)
  }
}
