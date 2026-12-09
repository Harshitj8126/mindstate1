import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { markScrapped } from "@/lib/elec-erp/serial-service"
export const runtime = "nodejs"

const schema = z.object({ reason: z.string().min(1, "reason is required") })

// ─── PATCH /api/v1/electronics/serials/[id]/mark-scrapped ─────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const serial = await markScrapped(ctx.tenant.id, id, parsed.data.reason)
    return json({ serial })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to mark serial as scrapped", 422)
  }
}
