import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import {
  createBroadcastV2,
  listBroadcastsV2,
} from "@/lib/broadcast-service-v2"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── GET /api/v1/broadcasts/v2?status=...&isRecurring=true ────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const status = req.nextUrl.searchParams.get("status") || undefined
  const isRecurringParam = req.nextUrl.searchParams.get("isRecurring")
  const isRecurring = isRecurringParam === "true" ? true : isRecurringParam === "false" ? false : undefined
  const limit = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 50)))
  const broadcasts = await listBroadcastsV2(ctx.tenant.id, { status, isRecurring, limit })
  return json({ broadcasts, total: broadcasts.length })
}

// ─── POST /api/v1/broadcasts/v2 ────────────────────────────────────────────────
const createSchema = z.object({
  name: z.string().min(1).max(120),
  message: z.string().min(1).max(5000),
  channel: z.string().optional(),
  audienceType: z.enum(["all", "segment", "individuals"]).default("all"),
  audienceFilter: z.record(z.string(), z.any()).optional(),
  templateId: z.string().optional(),
  recipientListId: z.string().optional(),
  scheduledAt: z.string().optional(),
  isRecurring: z.boolean().optional(),
  recurringPattern: z.enum(["daily", "weekly", "monthly"]).optional(),
  recurringEndDate: z.string().optional(),
  personalized: z.boolean().optional(),
  aiGenerated: z.boolean().optional(),
  conversationId: z.string().optional(),
  connectedChannelId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    const result = await createBroadcastV2(ctx.tenant.id, {
      name: parsed.data.name,
      message: parsed.data.message,
      channel: parsed.data.channel,
      audienceType: parsed.data.audienceType,
      audienceFilter: parsed.data.audienceFilter,
      templateId: parsed.data.templateId,
      recipientListId: parsed.data.recipientListId,
      scheduledAt: parsed.data.scheduledAt ? new Date(parsed.data.scheduledAt) : null,
      isRecurring: parsed.data.isRecurring,
      recurringPattern: parsed.data.recurringPattern,
      recurringEndDate: parsed.data.recurringEndDate ? new Date(parsed.data.recurringEndDate) : null,
      personalized: parsed.data.personalized,
      aiGenerated: parsed.data.aiGenerated,
      conversationId: parsed.data.conversationId,
      connectedChannelId: parsed.data.connectedChannelId,
    })
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "broadcast_v2_created_via_api",
        broadcastId: result.broadcast.id,
        recipientCount: result.recipientCount,
        optOutPromptShown: result.optOutPromptShown,
      },
    }).catch(() => {})
    return json(
      {
        broadcast: result.broadcast,
        recipientCount: result.recipientCount,
        recipientsPreview: result.recipientsPreview,
        optOutPromptShown: result.optOutPromptShown,
      },
      201,
    )
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to create broadcast", 500)
  }
}
