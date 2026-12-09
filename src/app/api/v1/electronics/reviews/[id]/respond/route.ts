import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { respondToReview } from "@/lib/elec-erp/review-service"
export const runtime = "nodejs"

const schema = z.object({
  ownerResponse: z.string().min(1, "ownerResponse required").max(2000),
})

// ─── POST /api/v1/electronics/reviews/[id]/respond ──────────────────────────────
// Owner's response to a customer review.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const review = await respondToReview(ctx.tenant.id, id, parsed.data.ownerResponse)
    return json({ review })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to respond to review", 422)
  }
}
