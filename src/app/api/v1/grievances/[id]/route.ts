// Grievance detail
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getGrievance } from "@/lib/grievance-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const grievance = await getGrievance(ctx.tenant.id, id)
  if (!grievance) return errorResponse("Grievance not found", 404)
  return json({ grievance })
}
