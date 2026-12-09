import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { valueExchange } from "@/lib/elec-erp/exchange-service"
export const runtime = "nodejs"

const schema = z.object({
  valuationAmount: z.number().min(0, "valuationAmount must be ≥ 0"),
  valuationBy: z.string().optional(),
  notes: z.string().optional(),
})

// ─── POST /api/v1/electronics/exchanges/[id]/value ──────────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const exchange = await valueExchange(ctx.tenant.id, id, {
      valuationAmount: parsed.data.valuationAmount,
      valuationBy: parsed.data.valuationBy ?? ctx.user.id,
      notes: parsed.data.notes,
    })
    return json({ exchange })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to value exchange", 422)
  }
}
