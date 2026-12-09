import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listOptOuts, addOptOut, removeOptOut } from "@/lib/safe-send-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/opt-outs?channel=...&limit=200 ──────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const channel = req.nextUrl.searchParams.get("channel") || undefined
  const limit = Math.min(500, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 200)))
  try {
    const optOuts = await listOptOuts(ctx.tenant.id, { channel, limit })
    return json({ optOuts, total: optOuts.length })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to list opt-outs", 500)
  }
}

const postSchema = z.object({
  phone: z.string().min(1),
  channel: z.string().default("whatsapp"),
  optOutPhrase: z.string().optional(),
  contactId: z.string().optional(),
})

// ─── POST /api/v1/opt-outs ────────────────────────────────────────────────────
// Manually add an opt-out (e.g. owner types a phone number from a customer
// who asked in-person to be removed from broadcasts).
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const result = await addOptOut(
      ctx.tenant.id,
      parsed.data.phone,
      parsed.data.channel,
      parsed.data.optOutPhrase,
      parsed.data.contactId,
    )
    return json({ optOut: result }, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to add opt-out", 500)
  }
}

// ─── DELETE /api/v1/opt-outs?phone=...&channel=... ──────────────────────────
// Remove an opt-out (if the business manually re-includes someone).
export async function DELETE(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const phone = req.nextUrl.searchParams.get("phone")
  const channel = req.nextUrl.searchParams.get("channel") || "whatsapp"
  if (!phone) return errorResponse("phone query param required", 422)
  try {
    const result = await removeOptOut(ctx.tenant.id, phone, channel)
    return json(result)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to remove opt-out", 500)
  }
}
