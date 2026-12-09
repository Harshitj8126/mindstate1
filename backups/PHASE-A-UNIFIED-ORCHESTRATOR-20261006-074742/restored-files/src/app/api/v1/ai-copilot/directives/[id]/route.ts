import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { toggleOwnerDirective, deleteOwnerDirective } from "@/lib/ai-copilot-service"
export const runtime = "nodejs"

const patchSchema = z.object({
  isActive: z.boolean().optional(),
})

// ─── PATCH /api/v1/ai-copilot/directives/[id] ───────────────────────────────
// Toggle a directive active/inactive.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any
  try { body = await req.json() } catch { body = {} }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    if (parsed.data.isActive !== undefined) {
      await toggleOwnerDirective(ctx.tenant.id, id, parsed.data.isActive)
    }
    return json({ ok: true, id, isActive: parsed.data.isActive })
  } catch (err: any) {
    const msg = err?.message || "Failed to update directive"
    if (msg.includes("not found")) return errorResponse(msg, 404)
    return errorResponse(msg, 500)
  }
}

// ─── DELETE /api/v1/ai-copilot/directives/[id] ──────────────────────────────
// Permanently delete a directive.
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    await deleteOwnerDirective(ctx.tenant.id, id)
    return json({ ok: true })
  } catch (err: any) {
    const msg = err?.message || "Failed to delete directive"
    if (msg.includes("not found")) return errorResponse(msg, 404)
    return errorResponse(msg, 500)
  }
}
