import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { preflightSafeSend } from "@/lib/safe-send-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const checkSchema = z.object({
  to: z.string().min(1),
  channel: z.string().default("whatsapp"),
  connectedChannelId: z.string().optional(),
  isNewContact: z.boolean().optional(),
})

// ─── POST /api/v1/safe-send/check ─────────────────────────────────────────────
// Pre-flight check: would this send be allowed? Returns `{ allowed: true }`
// or `{ allowed: false, reason, details }` WITHOUT actually sending. Used by
// the dashboard to warn the user before they hit the send button.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = checkSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const result = await preflightSafeSend(ctx.tenant.id, {
      to: parsed.data.to,
      channel: parsed.data.channel,
      connectedChannelId: parsed.data.connectedChannelId,
      isNewContact: parsed.data.isNewContact,
      source: "broadcast",
    })
    return json(result)
  } catch (e: any) {
    return errorResponse(e?.message || "Pre-flight check failed", 500)
  }
}
