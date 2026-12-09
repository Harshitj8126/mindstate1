import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { listPersonaOverrides, createPersonaOverride, togglePersonaOverride, deletePersonaOverride } from "@/lib/ai-copilot-service"
export const runtime = "nodejs"

const CATEGORIES = ["tone", "language", "formality", "formatting", "other"] as const

// ─── GET /api/v1/ai-copilot/persona ─────────────────────────────────────────
// List active persona overrides.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const includeInactive = sp.get("includeInactive") === "true"
  try {
    const overrides = await listPersonaOverrides(ctx.tenant.id, includeInactive)
    return json({ overrides, total: overrides.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list persona overrides", 500)
  }
}

const createSchema = z.object({
  overrideText: z.string().min(1).max(500),
  category: z.enum(CATEGORIES),
})

// ─── POST /api/v1/ai-copilot/persona ────────────────────────────────────────
// Create a new persona override.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const override = await createPersonaOverride(ctx.tenant.id, ctx.user.id, parsed.data.overrideText, parsed.data.category)
    return json({ override }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create persona override", 500)
  }
}

// ─── PATCH /api/v1/ai-copilot/persona (uses ?id=... query param) ────────────
// Toggle a persona override active/inactive.
export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const id = sp.get("id")
  if (!id) return errorResponse("id query parameter is required", 422)
  let body: any
  try { body = await req.json() } catch { body = {} }
  try {
    if (typeof body.isActive === "boolean") {
      await togglePersonaOverride(ctx.tenant.id, id, body.isActive)
    }
    return json({ ok: true, id, isActive: body.isActive })
  } catch (err: any) {
    const msg = err?.message || "Failed to update persona override"
    if (msg.includes("not found")) return errorResponse(msg, 404)
    return errorResponse(msg, 500)
  }
}

// ─── DELETE /api/v1/ai-copilot/persona?id=... ───────────────────────────────
// Permanently delete a persona override.
export async function DELETE(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const id = sp.get("id")
  if (!id) return errorResponse("id query parameter is required", 422)
  try {
    await deletePersonaOverride(ctx.tenant.id, id)
    return json({ ok: true })
  } catch (err: any) {
    const msg = err?.message || "Failed to delete persona override"
    if (msg.includes("not found")) return errorResponse(msg, 404)
    return errorResponse(msg, 500)
  }
}
