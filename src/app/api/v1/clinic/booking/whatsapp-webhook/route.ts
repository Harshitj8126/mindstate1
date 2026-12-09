import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { receiveWhatsAppBooking } from "@/lib/clinic/multi-channel-coordinator"
export const runtime = "nodejs"

// This route is called internally by /api/v1/whatsapp/webhook when a clinic-booking
// intent is detected. NOT directly callable by Meta (no HMAC verification).
const schema = z.object({
  tenantId: z.string(),
  phoneNumber: z.string(),
  text: z.string(),
  connectedChannelId: z.string(),
})

export async function POST(req: NextRequest) {
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await receiveWhatsAppBooking(parsed.data)
    return json(result, result.appointment ? 201 : 200)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to process WhatsApp booking", 422)
  }
}
