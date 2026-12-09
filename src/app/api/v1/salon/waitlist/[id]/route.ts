import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { confirmWaitlistEntry } from "@/lib/salon-waitlist"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/salon/waitlist/[id]?action=confirm|cancel
// Body (confirm): { scheduledAt: "ISO datetime" }
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { id } = await params

  const action = req.nextUrl.searchParams.get("action") || "confirm"
  const body = await req.json().catch(() => ({}))

  if (action === "confirm") {
    const schema = z.object({ scheduledAt: z.string() })
    const parsed = schema.safeParse(body)
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)
    const result = await confirmWaitlistEntry(id, new Date(parsed.data.scheduledAt))
    if (!result.success) return errorResponse(result.error, 400)
    return json({ appointment: result.data })
  }
  if (action === "cancel") {
    // Just mark as cancelled — no booking
    const { db } = await import("@/lib/db")
    await db.salonWaitlist.update({ where: { id }, data: { status: "cancelled" } })
    return json({ success: true })
  }
  return errorResponse("Unknown action", 400)
}
