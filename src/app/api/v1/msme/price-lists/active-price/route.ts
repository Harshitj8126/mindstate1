import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getActivePriceFor } from "@/lib/msme-erp/price-list-service"
export const runtime = "nodejs"

const schema = z.object({
  productId: z.string().optional(),
  serviceId: z.string().optional(),
  customerSegment: z.string(),
  qty: z.number(),
  date: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await getActivePriceFor(ctx.tenant.id, {
      productId: parsed.data.productId,
      serviceId: parsed.data.serviceId,
      customerSegment: parsed.data.customerSegment,
      qty: parsed.data.qty,
      date: parsed.data.date ? new Date(parsed.data.date) : undefined,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch active price", 422)
  }
}
