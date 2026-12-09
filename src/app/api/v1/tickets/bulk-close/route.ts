import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { bulkClose } from "@/lib/ticket-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/tickets/bulk-close — requirement 7 — bulk close. Only closes
// tickets that are ACTUALLY status="resolved" — tickets that merely look
// resolved in wording but are still status="open" are skipped + returned
// in skippedIds so the user knows which tickets need to be resolved first.
//
// Body: { ticketIds: string[] }
const schema = z.object({
  ticketIds: z.array(z.string().min(1)).min(1).max(500),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    const result = await bulkClose(
      ctx.tenant.id,
      parsed.data.ticketIds,
      ctx.user.id,
      ctx.user.name || ctx.user.email
    )
    return json(result)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to bulk close tickets", 400)
  }
}
