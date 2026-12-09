import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { markReturned } from "@/lib/elec-erp/serial-service"
export const runtime = "nodejs"

const schema = z.object({ reason: z.string().optional() })

// ─── PATCH /api/v1/electronics/serials/[id]/mark-returned ─────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { body = {} }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const serial = await markReturned(ctx.tenant.id, id, parsed.data.reason)
    return json({ serial })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to mark serial as returned", 422)
  }
}
