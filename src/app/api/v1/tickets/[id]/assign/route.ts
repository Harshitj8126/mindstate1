import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { assignTicket } from "@/lib/ticket-service"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/tickets/[id]/assign — assign the ticket to a teammate.
//
// Body: { assigneeId: string | null }   (null = unassign)
//
// Logs an "assigned" TicketEvent. Sets firstResponseAt the first time the
// ticket gets assigned.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const assigneeId = body.assigneeId === null || body.assigneeId === undefined ? null : String(body.assigneeId)

  try {
    const ticket = await assignTicket(
      ctx.tenant.id,
      id,
      assigneeId,
      ctx.user.id,
      ctx.user.name || ctx.user.email
    )
    return json({ ticket })
  } catch (e: any) {
    const msg = e?.message || "Failed to assign ticket"
    const status = /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
