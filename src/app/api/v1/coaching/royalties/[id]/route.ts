import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getRoyalty } from "@/lib/coaching-erp/royalty-service"

// ─── GET /api/v1/coaching/royalties/[id] ───────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const royalty = await getRoyalty(ctx.tenant.id, id)
  if (!royalty) return errorResponse("Royalty not found", 404)
  return json({ royalty })
}
