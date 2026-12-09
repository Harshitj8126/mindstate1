import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import {
  createBroadcast,
  listBroadcasts,
  getBroadcastRecipients,
} from "@/lib/broadcast-service"
import { generateContent } from "@/lib/proactive-ai"
import { z } from "zod"

// ─── GET /api/v1/broadcasts?status=... ───────────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const status = req.nextUrl.searchParams.get("status") || undefined
  const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 50)))

  const broadcasts = await listBroadcasts(ctx.tenant.id, status, limit)
  return json({ broadcasts, total: broadcasts.length })
}

// ─── POST /api/v1/broadcasts ─────────────────────────────────────────────────
const createSchema = z.object({
  name: z.string().min(1).max(120),
  message: z.string().min(1).max(2000),
  channel: z.string().optional(),
  audienceType: z.enum(["all", "segment", "individuals"]).default("all"),
  audienceFilter: z.record(z.string(), z.any()).optional(),
  scheduledAt: z.string().optional(),
  aiGenerated: z.boolean().optional(),
  conversationId: z.string().optional(),
  // Optional: when caller wants the AI to auto-generate the message body
  generateContent: z
    .object({
      contentType: z.enum(["daily_special", "festival_greeting", "birthday", "promo"]),
      payload: z.record(z.string(), z.any()).optional(),
      preferredLanguage: z.string().optional(),
    })
    .optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  let message = parsed.data.message
  let aiGenerated = parsed.data.aiGenerated || false

  // Optional AI content generation pass
  if (parsed.data.generateContent) {
    try {
      const generated = await generateContent({
        tenantId: ctx.tenant.id,
        businessName: ctx.tenant.name,
        businessType: ctx.tenant.businessType,
        city: ctx.tenant.city,
        contentType: parsed.data.generateContent.contentType,
        payload: parsed.data.generateContent.payload || {},
        preferredLanguage: parsed.data.generateContent.preferredLanguage,
      })
      message = generated.message
      aiGenerated = true
    } catch (e: any) {
      return errorResponse(`AI content generation failed: ${e?.message || e}`, 500)
    }
  }

  try {
    const scheduledAt = parsed.data.scheduledAt ? new Date(parsed.data.scheduledAt) : null
    const result = await createBroadcast(ctx.tenant.id, {
      name: parsed.data.name,
      message,
      channel: parsed.data.channel,
      audienceType: parsed.data.audienceType,
      audienceFilter: parsed.data.audienceFilter,
      scheduledAt,
      aiGenerated,
      conversationId: parsed.data.conversationId,
    })
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: { action: "broadcast_created_via_api", broadcastId: result.broadcast.id, recipientCount: result.recipientCount },
    }).catch(() => {})
    return json({ broadcast: result.broadcast, recipientCount: result.recipientCount, recipientsPreview: result.recipientsPreview }, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to create broadcast", 500)
  }
}

// ─── POST /api/v1/broadcasts?action=preview-audience ─────────────────────────
// Convenience: dry-run an audience filter to preview recipient count before saving.
export async function PUT(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  if (!body.audienceType) return errorResponse("audienceType required", 422)

  try {
    const recipients = await getBroadcastRecipients(
      ctx.tenant.id,
      body.audienceType,
      body.audienceFilter || {}
    )
    return json({ recipientCount: recipients.length, sample: recipients.slice(0, 20) })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to preview audience", 500)
  }
}
