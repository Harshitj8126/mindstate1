import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { listTeammates } from "@/lib/team-service"

export const runtime = "nodejs"
export const maxDuration = 10

// GET /api/v1/dev/team — list teammates.
// Returns the tenant's user roster (id, name, email, role, isActive, lastLogin)
// so the developer API consumer can resolve assignee IDs.
export async function GET(req: NextRequest) {
  const guard = await requireDevAccess(req, "team:read")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const teammates = await listTeammates(ctx.tenant.id)
  return json({ teammates, total: teammates.length })
}
