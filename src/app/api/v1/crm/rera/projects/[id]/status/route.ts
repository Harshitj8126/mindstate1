import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getQuarterlyUpdateStatus } from "@/lib/real-estate-rera"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/rera/projects/[id]/status
// Returns the current quarter's update, the next due quarter, and the full
// history of past updates for a project.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const result = await getQuarterlyUpdateStatus(ctx.tenant.id, id)
  return json(result)
}
