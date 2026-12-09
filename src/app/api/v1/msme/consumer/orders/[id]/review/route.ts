import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createReview } from "@/lib/msme-erp/ecom-review-service"
export const runtime = "nodejs"

// Consumer posts a review after delivery. Body uses the same schema as the
// merchant-side review endpoint (ecom/reviews POST) but is invoked from the
// consumer app after order delivery.
const reviewSchema = z.object({
  listingId: z.string().optional(),
  orderId: z.string().optional(),
  consumerId: z.string().optional(),
  reviewerName: z.string().min(1),
  rating: z.number().int().min(1).max(5),
  title: z.string().optional(),
  body: z.string().optional(),
  photosJson: z.string().optional(),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = reviewSchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    // Default orderId to the path id if not provided in body.
    const data: any = { ...parsed.data, orderId: parsed.data.orderId || id }
    const review = await createReview(ctx.tenant.id, data)
    return json({ review }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create review", 422)
  }
}
