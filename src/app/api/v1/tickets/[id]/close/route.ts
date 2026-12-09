import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { closeTicket } from "@/lib/ticket-service"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/tickets/[id]/close — close the ticket.
//
// Sets status="closed" + closedAt=now() + logs a "closed" event. No body
// required. Use this for closing individual tickets; for closing many
// resolved tickets at once, use POST /api/v1/tickets/bulk-close.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  try {
    const ticket = await closeTicket(
      ctx.tenant.id,
      id,
      ctx.user.id,
      ctx.user.name || ctx.user.email
    )
    return json({ ticket })
  } catch (e: any) {
    const msg = e?.message || "Failed to close ticket"
    const status = /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
