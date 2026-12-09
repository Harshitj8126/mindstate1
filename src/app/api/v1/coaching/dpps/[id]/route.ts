import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getDpp, updateDpp, deleteDpp } from "@/lib/coaching-erp/dpp-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  const dpp = await getDpp(ctx.tenant.id, id)
  if (!dpp) return errorResponse("DPP not found", 404)
  return json({ dpp })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const updated = await updateDpp(ctx.tenant.id, id, body)
    return json({ dpp: updated })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to update DPP", 400)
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
    const result = await deleteDpp(ctx.tenant.id, id)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to delete DPP", 400)
  }
}
