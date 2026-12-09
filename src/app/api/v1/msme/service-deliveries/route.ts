import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getDeliveries, recordDelivery } from "@/lib/msme-erp/service-delivery-service"
export const runtime = "nodejs"

const schema = z.object({
  serviceRequestId: z.string(),
  deliveredByContactId: z.string().optional(),
  deliveredByName: z.string(),
  deliveredAt: z.coerce.date(),
  location: z.string().optional(),
  locationLat: z.number().optional(),
  locationLng: z.number().optional(),
  deliveryNotes: z.string().optional(),
  customerSignatureBase64: z.string().optional(),
  photosJson: z.string().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const filter: any = {}
  const serviceRequestId = url.searchParams.get("serviceRequestId"); if (serviceRequestId) filter.serviceRequestId = serviceRequestId
  const deliveredByContactId = url.searchParams.get("deliveredByContactId"); if (deliveredByContactId) filter.deliveredByContactId = deliveredByContactId
  const startDate = url.searchParams.get("startDate")
  const endDate = url.searchParams.get("endDate")
  if (startDate) filter.startDate = new Date(startDate)
  if (endDate) filter.endDate = new Date(endDate)
  try {
    const deliveries = await getDeliveries(ctx.tenant.id, filter)
    return json({ deliveries })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list deliveries", 422)
  }
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await recordDelivery(ctx.tenant.id, parsed.data as any)
    return json(result, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to record delivery", 422)
  }
}
