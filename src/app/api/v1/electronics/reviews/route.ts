import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { recordReview, getReviews, type ReviewFilter, type ReviewInput } from "@/lib/elec-erp/review-service"
export const runtime = "nodejs"

const createSchema = z.object({
  customerPhone: z.string().min(1, "customerPhone required"),
  customerName: z.string().optional().nullable(),
  reviewType: z.string().min(1, "reviewType required"),
  referenceId: z.string().min(1, "referenceId required"),
  productId: z.string().optional().nullable(),
  rating: z.number().int().min(1).max(5),
  title: z.string().optional().nullable(),
  feedback: z.string().optional().nullable(),
  photosJson: z.array(z.string()).optional(),
  source: z.string().optional(),
})

// ─── POST /api/v1/electronics/reviews ──────────────────────────────────────────
// Record a customer review (product / service / store). Auto-verify if we can
// prove the customer actually bought / used.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const d = parsed.data
  const input: ReviewInput = {
    customerPhone: d.customerPhone,
    customerName: d.customerName ?? null,
    reviewType: d.reviewType,
    referenceId: d.referenceId,
    productId: d.productId ?? null,
    rating: d.rating,
    title: d.title ?? null,
    feedback: d.feedback ?? null,
    photosJson: d.photosJson ?? null,
    source: d.source,
  }
  try {
    const review = await recordReview(ctx.tenant.id, input)
    return json({ review }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to record review", 422)
  }
}

// ─── GET /api/v1/electronics/reviews ────────────────────────────────────────────
// List reviews. Filter: reviewType, referenceId, productId, customerPhone,
// isPublic, isVerified, dateRange, page, pageSize.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1)
  const pageSize = Math.min(Math.max(parseInt(sp.get("pageSize") || "20", 10) || 20, 1), 100)
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")

  const filter: ReviewFilter = {
    page,
    pageSize,
    reviewType: sp.get("reviewType") || undefined,
    referenceId: sp.get("referenceId") || undefined,
    productId: sp.get("productId") || undefined,
    customerPhone: sp.get("customerPhone") || undefined,
    isPublic: sp.get("isPublic") === null ? undefined : sp.get("isPublic") === "true" ? true : sp.get("isPublic") === "false" ? false : undefined,
    isVerified: sp.get("isVerified") === null ? undefined : sp.get("isVerified") === "true" ? true : sp.get("isVerified") === "false" ? false : undefined,
    dateRange: (dateFrom || dateTo)
      ? { from: dateFrom ? new Date(dateFrom) : undefined, to: dateTo ? new Date(dateTo) : undefined }
      : undefined,
  }

  try {
    const result = await getReviews(ctx.tenant.id, filter)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list reviews", 422)
  }
}
