import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { findUnassignedTickets } from "@/lib/ticket-service"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/tickets/unassigned — list tickets where assignedTo IS NULL AND
// status IN ('open', 'in_progress'). These are the tickets the owner / team
// lead should triage + assign.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const tickets = await findUnassignedTickets(ctx.tenant.id)
  return json({ tickets, count: tickets.length })
}
