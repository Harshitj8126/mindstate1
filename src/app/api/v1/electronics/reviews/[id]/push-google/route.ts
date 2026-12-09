import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { pushToGoogleReview } from "@/lib/elec-erp/review-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/reviews/[id]/push-google ─────────────────────────
// Send the customer a WhatsApp message with a Google review link.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await pushToGoogleReview(ctx.tenant.id, id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to push to Google review", 422)
  }
}
