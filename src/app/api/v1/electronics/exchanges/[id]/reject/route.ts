import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { rejectExchange } from "@/lib/elec-erp/exchange-service"
export const runtime = "nodejs"

const schema = z.object({ reason: z.string().min(1, "reason is required") })

// ─── POST /api/v1/electronics/exchanges/[id]/reject ─────────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const exchange = await rejectExchange(ctx.tenant.id, id, parsed.data.reason)
    return json({ exchange })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to reject exchange", 422)
  }
}
