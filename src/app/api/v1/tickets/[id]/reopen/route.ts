import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { reopenTicket } from "@/lib/ticket-service"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/tickets/[id]/reopen — reopen a resolved/closed ticket.
//
// Sets status="open" + clears resolvedAt + closedAt + logs a "reopened"
// event. No body required.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  try {
    const ticket = await reopenTicket(
      ctx.tenant.id,
      id,
      ctx.user.id,
      ctx.user.name || ctx.user.email
    )
    return json({ ticket })
  } catch (e: any) {
    const msg = e?.message || "Failed to reopen ticket"
    const status = /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
