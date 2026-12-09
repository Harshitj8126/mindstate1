import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { scheduleRenewalNudges } from "@/lib/elec-erp/amc-renewal-nudge-service"
export const runtime = "nodejs"

const schema = z.object({
  daysBeforeExpiry: z.number().int().min(1).max(180).optional(),
})

// ─── POST /api/v1/electronics/amc-renewal-nudges/schedule ────────────────────────
// Schedule renewal nudges for active AMC contracts ending within
// `daysBeforeExpiry` days (default 30).
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any = {}
  try { body = await req.json() } catch { /* body optional */ }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await scheduleRenewalNudges(ctx.tenant.id, parsed.data.daysBeforeExpiry ?? 30)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to schedule renewal nudges", 422)
  }
}
