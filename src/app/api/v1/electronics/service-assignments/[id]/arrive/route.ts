import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { arriveAtSite } from "@/lib/elec-erp/service-request-service"
export const runtime = "nodejs"

const schema = z.object({ arrivedAt: z.coerce.date().optional() })

// ─── POST /api/v1/electronics/service-assignments/[id]/arrive ──────────────
// technician marks arrived
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any = {}
  try { body = await req.json() } catch { /* body optional */ }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const assignment = await arriveAtSite(ctx.tenant.id, id, parsed.data.arrivedAt)
    return json({ assignment })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to mark arrived", 422)
  }
}
