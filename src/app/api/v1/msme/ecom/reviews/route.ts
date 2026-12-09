import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createReview, getReviews } from "@/lib/msme-erp/ecom-review-service"
export const runtime = "nodejs"

const createSchema = z.object({
  listingId: z.string().optional(),
  orderId: z.string().optional(),
  consumerId: z.string().optional(),
  reviewerName: z.string().min(1),
  rating: z.number().int().min(1).max(5),
  title: z.string().optional(),
  body: z.string().optional(),
  photosJson: z.string().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const filter: any = {}
  const listingId = url.searchParams.get("listingId"); if (listingId) filter.listingId = listingId
  const rating = url.searchParams.get("rating"); if (rating) filter.rating = parseInt(rating, 10)
  const status = url.searchParams.get("status"); if (status) filter.status = status
  const page = url.searchParams.get("page"); if (page) filter.page = parseInt(page, 10)
  const pageSize = url.searchParams.get("pageSize"); if (pageSize) filter.pageSize = parseInt(pageSize, 10)
  try {
    const reviews = await getReviews(ctx.tenant.id, filter)
    return json({ reviews })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list reviews", 422)
  }
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const review = await createReview(ctx.tenant.id, parsed.data as any)
    return json({ review }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create review", 422)
  }
}
