import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { upgradeFromQrToBusiness } from "@/lib/whatsapp-business-service"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/channels/whatsapp-business/upgrade
// Owner-only. The upgrade path: disconnect a QR-based WhatsApp channel +
// create a new official WhatsApp Business API channel on the same number.
// Preserves conversation history (the old channel's conversations stay
// linked to the old channel id; new conversations use the new channel id).
const bodySchema = z.object({
  qrChannelId: z.string().min(1, "qrChannelId is required"),
  phoneNumberId: z.string().min(5, "phone_number_id is required"),
  wabaId: z.string().min(5, "waba_id is required"),
  accessToken: z.string().min(20, "access_token is required"),
  phoneNumber: z.string().min(8, "phoneNumber is required"),
  businessId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can upgrade to WhatsApp Business API", 403)
  }
  const body = await req.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  try {
    const result = await upgradeFromQrToBusiness(ctx.tenant.id, parsed.data)
    return json({ success: true, ...result })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to upgrade to WhatsApp Business API", 400)
  }
}
