import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import {
  listWebhooks,
  registerWebhook,
  getEventTypes,
} from "@/lib/webhook-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 10

// GET /api/v1/dev/webhooks — list webhook endpoints + the event-type catalogue.
export async function GET(req: NextRequest) {
  const guard = await requireDevAccess(req, "webhooks:read")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const [webhooks, eventTypes] = await Promise.all([
    listWebhooks(ctx.tenant.id),
    Promise.resolve(getEventTypes()),
  ])
  return json({ webhooks, total: webhooks.length, eventTypes })
}

// POST /api/v1/dev/webhooks — register a new webhook endpoint.
// Body: { url, name?, eventTypes: string[] }
// Returns { endpoint, secret } — the secret is shown ONCE here, just like an
// API key. Store it securely on the receiving system to verify HMAC signatures.
const postSchema = z.object({
  url: z.string().url(),
  name: z.string().max(120).optional(),
  eventTypes: z.array(z.string()).min(1),
})

export async function POST(req: NextRequest) {
  const guard = await requireDevAccess(req, "webhooks:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const result = await registerWebhook(ctx.tenant.id, {
      url: parsed.data.url,
      name: parsed.data.name || null,
      eventTypes: parsed.data.eventTypes,
    })
    return json(result, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to register webhook", 400)
  }
}
