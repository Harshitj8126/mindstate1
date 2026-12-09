import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { roundRobinAssign } from "@/lib/inbox-service"

// POST /api/v1/inbox/conversations/[id]/round-robin
//
// Picks the next active teammate (by createdAt order, skipping the current
// assignee) and assigns the conversation to them. Round-robin keeps the
// load even across teammates.
//
// If there are no active teammates in the tenant, returns assignedTo=null.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await roundRobinAssign(ctx, id)
    return json(result)
  } catch (e: any) {
    const msg = e.message || "Failed to round-robin assign"
    const status = /Not authorized|scope/.test(msg) ? 403 : /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
