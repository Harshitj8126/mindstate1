import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { completeExchange } from "@/lib/elec-erp/exchange-service"
export const runtime = "nodejs"

const schema = z.object({ saleId: z.string().min(1, "saleId is required") })

// ─── POST /api/v1/electronics/exchanges/[id]/complete ────────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const exchange = await completeExchange(ctx.tenant.id, id, parsed.data.saleId)
    return json({ exchange })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to complete exchange", 422)
  }
}
