import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { verifyReview } from "@/lib/elec-erp/review-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/reviews/[id]/verify ──────────────────────────────
// Verify a customer review (mark isVerified=true if we can prove the customer
// bought / used the referenced product or service).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const verified = await verifyReview(ctx.tenant.id, id)
    return json({ verified })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to verify review", 422)
  }
}
