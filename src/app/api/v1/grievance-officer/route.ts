// Tenant grievance officer — get + upsert
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getGrievanceOfficer, setGrievanceOfficer } from "@/lib/grievance-officer-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const officer = await getGrievanceOfficer(ctx.tenant.id)
  return json({ officer })
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only owner can configure grievance officer", 403)
  }
  const body = await req.json().catch(() => ({}))
  if (!body.name || !body.email || !body.phone) {
    return errorResponse("name, email, phone are required", 400)
  }
  const officer = await setGrievanceOfficer(ctx.tenant.id, body)
  return json({ officer })
}
