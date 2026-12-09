import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { replyToReview } from "@/lib/msme-erp/ecom-review-service"
export const runtime = "nodejs"

const bodySchema = z.object({
  reply: z.string().min(1),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = bodySchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const review = await replyToReview(ctx.tenant.id, id, parsed.data.reply)
    return json({ review })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to reply to review", 422)
  }
}
