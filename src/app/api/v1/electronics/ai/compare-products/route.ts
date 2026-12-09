import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { compareProducts } from "@/lib/elec-erp/product-compare-service"
export const runtime = "nodejs"

const schema = z.object({
  productIds: z.array(z.string().min(1)).min(2, "At least 2 productIds required").max(6, "At most 6 productIds at a time"),
  useCase: z.string().optional(),
})

// ─── POST /api/v1/electronics/ai/compare-products ────────────────────────────────
// AI side-by-side comparison of 2-6 products. Body: { productIds[], useCase? }
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await compareProducts(ctx.tenant.id, parsed.data.productIds, parsed.data.useCase ?? null)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to compare products", 422)
  }
}
