import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { setAvailability } from "@/lib/team-service"

export const runtime = "nodejs"
export const maxDuration = 10

// POST /api/v1/admin/team/[id]/availability
// Owner-only (or the teammate setting their own availability). Body: { availability: "available" | "away" }
// Sets the teammate's availability. Respected by the Phase 3 round-robin
// automation — "away" teammates are skipped during assignment.
const bodySchema = z.object({
  availability: z.enum(["available", "away"]),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id: userId } = await params
  // Owner can set any teammate's availability. A teammate can set their own.
  if (ctx.user.role !== "owner" && ctx.user.id !== userId) {
    return errorResponse("Only the owner or the teammate themselves can set availability", 403)
  }
  const body = await req.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  try {
    const updated = await setAvailability(ctx.tenant.id, userId, parsed.data.availability)
    return json({ teammate: updated })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to set availability", 400)
  }
}
