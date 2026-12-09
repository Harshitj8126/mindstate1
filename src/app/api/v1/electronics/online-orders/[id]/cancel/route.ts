import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { cancelOrder } from "@/lib/elec-erp/online-order-service"
export const runtime = "nodejs"

const schema = z.object({
  reason: z.string().min(1, "reason is required"),
})

// ─── POST /api/v1/electronics/online-orders/[id]/cancel ───────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const order = await cancelOrder(ctx.tenant.id, id, parsed.data.reason)
    return json({ order })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to cancel order", 422)
  }
}
