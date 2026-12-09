import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { handleReminderDeliveryStatus } from "@/lib/clinic/reminder-service"
export const runtime = "nodejs"

// Webhook from WhatsApp/SMS/FCM — no auth (uses HMAC signature in production).
const schema = z.object({
  reminderLogId: z.string(),
  status: z.enum(["delivered", "read", "failed"]),
  externalMessageId: z.string().optional(),
  errorMessage: z.string().optional(),
})

export async function POST(req: NextRequest) {
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    await handleReminderDeliveryStatus(parsed.data.reminderLogId, parsed.data.status, parsed.data.externalMessageId, parsed.data.errorMessage)
    return json({ ok: true })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update status", 422)
  }
}
