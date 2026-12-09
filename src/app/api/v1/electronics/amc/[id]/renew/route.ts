import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { renewAmc } from "@/lib/elec-erp/amc-service"
export const runtime = "nodejs"

const schema = z.object({
  newPrice: z.number().min(0).optional(),
  newMonths: z.number().int().min(1).optional(),
  newStartDate: z.coerce.date().optional(),
})

// ─── POST /api/v1/electronics/amc/[id]/renew ────────────────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any = {}
  try { body = await req.json() } catch { /* body optional */ }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const contract = await renewAmc(ctx.tenant.id, id, parsed.data)
    return json({ contract })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to renew AMC", 422)
  }
}
