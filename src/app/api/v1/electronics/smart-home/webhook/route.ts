import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { webhookHandler } from "@/lib/elec-erp/smart-home-service"
export const runtime = "nodejs"

const schema = z.object({
  platform: z.string().min(1, "platform is required"),
  registrationId: z.string().min(1, "registrationId is required"),
  event: z.string().min(1, "event is required"),
  signature: z.string().optional(),
  platformRegistrationId: z.string().optional(),
})

// ─── POST /api/v1/electronics/smart-home/webhook ─────────────────────────────
// PUBLIC — no auth (called by smart-home platform). The tenantId is taken
// from the registration record itself.
export async function POST(req: NextRequest) {
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  // Signature may also be passed in the X-Platform-Signature header.
  const headerSignature = req.headers.get("x-platform-signature") || undefined
  const signature = parsed.data.signature || headerSignature
  try {
    const updated = await webhookHandler(
      "__webhook__",
      parsed.data.platform,
      {
        platform: parsed.data.platform,
        registrationId: parsed.data.registrationId,
        event: parsed.data.event,
        signature,
        platformRegistrationId: parsed.data.platformRegistrationId,
      },
      signature
    )
    return json({ registration: updated })
  } catch (err: any) {
    return errorResponse(err?.message || "Webhook handling failed", 422)
  }
}
