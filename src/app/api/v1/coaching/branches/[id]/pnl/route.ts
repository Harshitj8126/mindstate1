import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getBranchPnL } from "@/lib/coaching-erp/branch-service"

// ─── GET /api/v1/coaching/branches/[id]/pnl ────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const period = req.nextUrl.searchParams.get("period") || new Date().toISOString().slice(0, 7)
  try {
    const pnl = await getBranchPnL(ctx.tenant.id, id, period)
    return json({ pnl })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to get P&L", 422)
  }
}
