import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getAverageRating } from "@/lib/msme-erp/ecom-review-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const rating = await getAverageRating(ctx.tenant.id, id)
    return json({ rating })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch rating", 422)
  }
}
