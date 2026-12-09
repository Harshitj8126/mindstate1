// Consumer + merchant grievances — file + list + detail
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { fileGrievance, listGrievances, getGrievance } from "@/lib/grievance-service"

export async function POST(req: NextRequest) {
  // Consumer files a grievance — supports both consumer auth (x-consumer-id header) and tenant auth
  const consumerId = req.headers.get("x-consumer-id")
  const ctx = await getAuthContext(req)
  const body = await req.json().catch(() => ({}))
  // Use consumerId from header or from tenant context
  const tenantId = ctx?.tenant.id || body.tenantId
  if (!tenantId) return errorResponse("Tenant ID required", 400)
  try {
    const grievance = await fileGrievance({
      consumerId: consumerId || undefined,
      tenantId,
      consumerName: body.consumerName || "Anonymous",
      consumerPhone: body.consumerPhone || "",
      consumerEmail: body.consumerEmail,
      orderId: body.orderId,
      category: body.category || "other",
      description: body.description || "",
      attachmentUrls: body.attachmentUrls,
    })
    return json({ grievance }, 201)
  } catch (e: any) { return errorResponse(e.message, 400) }
}

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const result = await listGrievances(ctx.tenant.id, {
    status: sp.get("status") || undefined,
    category: sp.get("category") || undefined,
    slaBreach: sp.get("slaBreach") === "true" ? true : undefined,
  }, { limit: Number(sp.get("limit") || 20), offset: Number(sp.get("offset") || 0) })
  return json(result)
}
