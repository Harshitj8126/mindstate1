import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/service-requests/[id] — get single service request
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const serviceRequest = await db.crmServiceRequest.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!serviceRequest) return errorResponse("Service request not found", 404)
  return json({ serviceRequest })
}
