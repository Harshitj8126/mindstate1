import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { cancelSubscription } from "@/lib/msme-erp/upi-autopay-service"
export const runtime = "nodejs"

const bodySchema = z.object({
  reason: z.string().optional(),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any = {}
  if (req.headers.get("content-length") && Number(req.headers.get("content-length")) > 0) {
    try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  }
  const parsed = bodySchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const subscription = await cancelSubscription(ctx.tenant.id, id, parsed.data.reason)
    return json({ subscription })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to cancel subscription", 422)
  }
}
