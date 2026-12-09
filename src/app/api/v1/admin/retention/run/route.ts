import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { runRetentionSweep } from "@/lib/retention-service"

export const runtime = "nodejs"
export const maxDuration = 60

// POST /api/v1/admin/retention/run
// Owner-only. Manually triggers a retention sweep — hard-deletes
// conversations older than maxAgeDays (default 730 = 24 months). The
// scheduler also runs this weekly via the `retention_sweep` jobType.
const bodySchema = z.object({
  maxAgeDays: z.number().int().min(30).max(3650).default(730),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can run a retention sweep", 403)
  }
  const body = await req.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const result = await runRetentionSweep(ctx.tenant.id, parsed.data.maxAgeDays)
  return json(result)
}
