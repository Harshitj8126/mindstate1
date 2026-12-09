import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
import { joinWaitlist, getWaitlist } from "@/lib/clinic/waitlist-service"
export const runtime = "nodejs"

const schema = z.object({
  doctorId: z.string(),
  serviceId: z.string().optional(),
  contactId: z.string().optional(),
  patientName: z.string(),
  patientPhone: z.string().optional(),
  preferredDate: z.string(),
  preferredTimeWindowStart: z.string().optional(),
  preferredTimeWindowEnd: z.string().optional(),
  priority: z.number().int().default(100),
  notificationChannel: z.enum(["whatsapp", "sms", "asset_push"]).default("whatsapp"),
})

export async function POST(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await joinWaitlist({ tenantId: ctx!.tenant.id, ...parsed.data })
    return json(result, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to join waitlist", 422)
  }
}

export async function GET(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const url = new URL(req.url)
  const doctorId = url.searchParams.get("doctorId")
  const date = url.searchParams.get("date") || undefined
  if (!doctorId) return errorResponse("doctorId is required", 422)
  try {
    const waitlist = await getWaitlist(ctx!.tenant.id, doctorId, date)
    return json({ waitlist })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch waitlist", 422)
  }
}
