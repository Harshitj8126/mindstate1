import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { cancelBroadcast } from "@/lib/elec-erp/bulk-wa-broadcast-service"
export const runtime = "nodejs"

const schema = z.object({
  reason: z.string().optional(),
})

// ─── POST /api/v1/electronics/bulk-wa-broadcasts/[id]/cancel ────────────────
// Cancel a broadcast. status='cancelled', notes=reason.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { body = {} }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const broadcast = await cancelBroadcast(ctx.tenant.id, id, parsed.data.reason)
    return json({ broadcast })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to cancel broadcast", 422)
  }
}
