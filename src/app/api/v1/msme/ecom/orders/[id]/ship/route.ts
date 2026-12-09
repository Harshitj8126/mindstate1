import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { markShipped } from "@/lib/msme-erp/ecom-order-service"
export const runtime = "nodejs"

const bodySchema = z.object({
  trackingId: z.string().min(1),
  courierPartner: z.string().min(1),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = bodySchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const order = await markShipped(ctx.tenant.id, id, parsed.data as any)
    return json({ order })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to ship order", 422)
  }
}
