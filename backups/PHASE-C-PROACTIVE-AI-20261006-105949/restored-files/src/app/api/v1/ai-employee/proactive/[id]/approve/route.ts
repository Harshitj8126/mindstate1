import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { approveProactiveAction } from "@/lib/ai-employee-proactive-service"
export const runtime = "nodejs"
export const maxDuration = 30

// ─── POST /api/v1/ai-employee/proactive/[id]/approve ───────────────────────
// Approve a proactive action. Owner-only (returns 403 for teammates).
// Executes the action (creates ASSET promo OR sends WhatsApp).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only the owner can approve proactive actions", 403)
  const { id } = await params
  try {
    const result = await approveProactiveAction(ctx.tenant.id, id, ctx.user.id)
    if (!result.ok) {
      const status = result.error?.includes("not found") ? 404 :
                      result.error?.includes("already") ? 409 : 500
      return errorResponse(result.error || "Failed to approve", status)
    }
    return json({ ok: true, executionResult: result.executionResult })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to approve proactive action", 500)
  }
}
