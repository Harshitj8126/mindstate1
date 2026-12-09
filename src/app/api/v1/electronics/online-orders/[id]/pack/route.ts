import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { markPacked } from "@/lib/elec-erp/online-order-service"
export const runtime = "nodejs"

const schema = z.object({
  trackingNumber: z.string().min(1, "trackingNumber is required"),
  trackingCarrier: z.string().min(1, "trackingCarrier is required"),
})

// ─── POST /api/v1/electronics/online-orders/[id]/pack ────────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const order = await markPacked(ctx.tenant.id, id, parsed.data)
    return json({ order })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to pack order", 422)
  }
}
