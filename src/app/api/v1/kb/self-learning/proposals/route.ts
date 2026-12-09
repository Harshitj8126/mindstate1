import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listProposals, getProposalStats } from "@/lib/self-learning-service"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/kb/self-learning/proposals
//
// Lists self-learning proposals for the tenant. Default filter: status="pending"
// (so the owner sees what needs review). Pass ?status=approved|rejected|expired
// to see historical proposals.
//
// Query params:
//   - status: "pending" (default) | "approved" | "rejected" | "expired"
//   - page, pageSize: pagination (default 1, 20; max 100)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const statusParam = url.searchParams.get("status")
  const status =
    statusParam === "pending" || statusParam === "approved" ||
    statusParam === "rejected" || statusParam === "expired"
      ? statusParam
      : "pending"
  const page = parseInt(url.searchParams.get("page") || "1", 10)
  const pageSize = parseInt(url.searchParams.get("pageSize") || "20", 10)
  const [list, stats] = await Promise.all([
    listProposals(ctx.tenant.id, { status, page, pageSize }),
    getProposalStats(ctx.tenant.id),
  ])
  return json({ ...list, stats })
}
