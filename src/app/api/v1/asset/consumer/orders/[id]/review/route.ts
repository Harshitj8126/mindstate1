// Consumer create review
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { createReview } from "@/lib/reviews-service"
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try { const review = await createReview({ consumerId, orderId: id, rating: body.rating || 5, reviewText: body.reviewText, reviewImageUrls: body.reviewImageUrls }); return json({ review }, 201) }
  catch (e: any) { return errorResponse(e.message, 400) }
}
