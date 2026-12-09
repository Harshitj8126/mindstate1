import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { hideReview } from "@/lib/msme-erp/ecom-review-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const review = await hideReview(ctx.tenant.id, id)
    return json({ review })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to hide review", 422)
  }
}
