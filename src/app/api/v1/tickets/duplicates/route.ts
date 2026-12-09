import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { findDuplicateTickets } from "@/lib/ticket-service"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/tickets/duplicates — requirement 8 — flag likely duplicate
// tickets. Compares ticket titles using Jaccard similarity over normalized
// word sets. Returns groups of tickets with similarity >= 0.5 (default).
//
// Optional `threshold` query param (0..1) overrides the similarity cutoff.
// Only tickets with status "open" or "in_progress" are compared.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const sp = req.nextUrl.searchParams
  const thresholdRaw = sp.get("threshold")
  let threshold = 0.5
  if (thresholdRaw) {
    const parsed = parseFloat(thresholdRaw)
    if (isNaN(parsed) || parsed < 0 || parsed > 1) {
      return errorResponse("threshold must be a number in [0,1]", 400)
    }
    threshold = parsed
  }

  const groups = await findDuplicateTickets(ctx.tenant.id, threshold)
  return json({ groups, count: groups.length, threshold })
}
