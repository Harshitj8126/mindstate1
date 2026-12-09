import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { getWebhook, updateWebhook, deleteWebhook } from "@/lib/webhook-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 10

// GET /api/v1/dev/webhooks/[id] — webhook endpoint detail (with recent deliveries).
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireDevAccess(req, "webhooks:read")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const { id } = await params
  const endpoint = await getWebhook(ctx.tenant.id, id)
  if (!endpoint) return errorResponse("Webhook endpoint not found", 404)
  return json({ endpoint })
}

// PATCH /api/v1/dev/webhooks/[id] — update webhook endpoint.
const patchSchema = z.object({
  url: z.string().url().optional(),
  name: z.string().max(120).nullable().optional(),
  eventTypes: z.array(z.string()).min(1).optional(),
  isActive: z.boolean().optional(),
})

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireDevAccess(req, "webhooks:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const endpoint = await updateWebhook(ctx.tenant.id, id, {
      url: parsed.data.url,
      name: parsed.data.name ?? undefined,
      eventTypes: parsed.data.eventTypes,
      isActive: parsed.data.isActive,
    })
    return json({ endpoint })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to update webhook", 400)
  }
}

// DELETE /api/v1/dev/webhooks/[id] — delete webhook endpoint.
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireDevAccess(req, "webhooks:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const { id } = await params
  try {
    await deleteWebhook(ctx.tenant.id, id)
    return json({ deleted: true })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to delete webhook", 400)
  }
}
