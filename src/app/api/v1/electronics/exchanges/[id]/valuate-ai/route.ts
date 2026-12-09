import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { runExchangeValuation } from "@/lib/elec-erp/exchange-valuation-service"
export const runtime = "nodejs"

const schema = z.object({
  imageUrl: z.string().url().optional(),
})

// ─── POST /api/v1/electronics/exchanges/[id]/valuate-ai ──────────────────────────
// Run Z.AI VLM valuation on the exchange's old-product image (or the
// explicitly-passed imageUrl). Body: { imageUrl? }
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any = {}
  try { body = await req.json() } catch { /* imageUrl is optional */ }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await runExchangeValuation(ctx.tenant.id, id, parsed.data.imageUrl)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to run AI valuation", 422)
  }
}
