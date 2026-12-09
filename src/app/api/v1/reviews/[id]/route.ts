// Merchant review detail + actions
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/reviews-service"
import { replyToReview, flagReview, hideReview } from "@/lib/reviews-service"
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const review = await (await import("@/lib/db")).db.orderReview.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!review) return errorResponse("Review not found", 404)
  return json({ review })
}
