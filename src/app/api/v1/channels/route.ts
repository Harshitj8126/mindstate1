import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listChannels, createChannel } from "@/lib/channel-service"
import { z } from "zod"

// ─── GET /api/v1/channels ──────────────────────────────────────────────────
// Lists all ConnectedChannel rows for the authenticated tenant. Optional
// `?type=whatsapp_qr|instagram|website` filter.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const typeParam = req.nextUrl.searchParams.get("type") as
    | "whatsapp_qr"
    | "instagram"
    | "website"
    | null
  const channels = await listChannels(ctx.tenant.id, typeParam || undefined)
  return json({ channels, total: channels.length })
}

// ─── POST /api/v1/channels ──────────────────────────────────────────────────
// Creates a new ConnectedChannel row. Body: { type, label?, chatbotId? }
// - type=whatsapp_qr → status starts "not_connected"; caller then POSTs /qr
//   to generate a QR + transition to "connecting"
// - type=instagram   → status starts "not_connected"; caller opens the IG
//   OAuth URL (GET /instagram/auth) to complete the connection
// - type=website     → status starts "connected" (website widgets have no
//   approval step); chatbotId is required for website channels
const createSchema = z.object({
  type: z.enum(["whatsapp_qr", "instagram", "website"]),
  label: z.string().max(120).optional(),
  chatbotId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const { type, label, chatbotId } = parsed.data
  if (type === "website" && !chatbotId) {
    return errorResponse("chatbotId is required for website channels", 422)
  }
  const channel = await createChannel(ctx.tenant.id, { type, label, chatbotId })
  return json({ channel }, 201)
}
