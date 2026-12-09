import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { connectWhatsAppBusiness } from "@/lib/whatsapp-business-service"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/channels/whatsapp-business/connect
// Owner-only. Connects an official WhatsApp Business API number with
// per-channel credentials (phone_number_id, waba_id, access_token). The
// credentials are validated by calling the Meta API before the channel is
// persisted — if the credentials are invalid, returns 400 with a clear error.
const bodySchema = z.object({
  phoneNumberId: z.string().min(5, "phone_number_id is required"),
  wabaId: z.string().min(5, "waba_id is required"),
  accessToken: z.string().min(20, "access_token is required"),
  phoneNumber: z.string().min(8, "phoneNumber is required"),
  businessId: z.string().optional(),
  label: z.string().max(100).optional(),
  chatbotId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can connect WhatsApp Business API", 403)
  }
  const body = await req.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  try {
    const result = await connectWhatsAppBusiness(ctx.tenant.id, parsed.data)
    return json({ success: true, ...result })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to connect WhatsApp Business API", 400)
  }
}
