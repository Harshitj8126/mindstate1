import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { markInstallInProgress } from "@/lib/elec-erp/install-service"
export const runtime = "nodejs"

const schema = z.object({ arrivedAt: z.coerce.date().optional() })

// ─── POST /api/v1/electronics/install-bookings/[id]/start ───────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any = {}
  try { body = await req.json() } catch { /* body optional */ }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const booking = await markInstallInProgress(ctx.tenant.id, id, parsed.data.arrivedAt)
    return json({ booking })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to start install booking", 422)
  }
}
