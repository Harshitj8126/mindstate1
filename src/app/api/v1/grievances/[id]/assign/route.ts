// Assign a grievance officer to a grievance (merchant action)
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { assignGrievanceOfficer } from "@/lib/grievance-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    await assignGrievanceOfficer(ctx.tenant.id, id, body.officerId)
    return json({ ok: true })
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}
