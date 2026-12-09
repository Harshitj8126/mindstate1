import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { receiveAssetBooking } from "@/lib/clinic/multi-channel-coordinator"
export const runtime = "nodejs"

const schema = z.object({
  consumerId: z.string(),
  doctorId: z.string(),
  serviceId: z.string(),
  slotStartTime: z.string(),
  patientName: z.string(),
  patientPhone: z.string().optional(),
  patientAge: z.number().int().positive().optional(),
  patientGender: z.string().optional(),
  complaint: z.string().optional(),
  idempotencyKey: z.string(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "medical_store" || (ctx.tenant.subType !== "clinic" && ctx.tenant.subType !== "small_hospital")) {
    return errorResponse("This feature is only available for clinic tenants", 403)
  }
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await receiveAssetBooking({
      tenantId: ctx.tenant.id,
      ...parsed.data,
    })
    return json(result, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create ASSET booking", 422)
  }
}
