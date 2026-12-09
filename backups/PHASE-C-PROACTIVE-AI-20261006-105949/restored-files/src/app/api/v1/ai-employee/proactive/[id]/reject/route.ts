import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { rejectProactiveAction } from "@/lib/ai-employee-proactive-service"
export const runtime = "nodejs"

const rejectSchema = z.object({
  reason: z.string().min(1, "reason is required").max(500),
})

// ─── POST /api/v1/ai-employee/proactive/[id]/reject ────────────────────────
// Reject a proactive action. Owner-only (returns 403 for teammates).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only the owner can reject proactive actions", 403)
  const { id } = await params
  let body: any
  try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = rejectSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const result = await rejectProactiveAction(ctx.tenant.id, id, ctx.user.id, parsed.data.reason)
    if (!result.ok) {
      const status = result.error?.includes("not found") ? 404 :
                      result.error?.includes("already") ? 409 : 500
      return errorResponse(result.error || "Failed to reject", status)
    }
    return json({ ok: true })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to reject proactive action", 500)
  }
}
