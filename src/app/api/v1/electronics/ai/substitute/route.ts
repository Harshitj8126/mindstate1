import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { recommendSubstitute } from "@/lib/elec-erp/substitute-recommend-service"
export const runtime = "nodejs"

const schema = z.object({
  originalProductId: z.string().min(1, "originalProductId required"),
  customerPhone: z.string().optional(),
})

// ─── POST /api/v1/electronics/ai/substitute ─────────────────────────────────────
// AI-recommend substitute products for an out-of-stock item.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await recommendSubstitute(
      ctx.tenant.id,
      parsed.data.originalProductId,
      parsed.data.customerPhone ?? null,
    )
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to recommend substitutes", 422)
  }
}
