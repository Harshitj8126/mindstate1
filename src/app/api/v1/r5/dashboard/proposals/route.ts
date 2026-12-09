import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// GET /api/v1/r5/dashboard/proposals — paginated pending R5 proposals
//
// Query params:
//   - status: "pending" (default) | "approved" | "rejected" | "executed" | "all"
//   - limit: 20 (default, max 100)
//   - offset: 0 (default)

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const url = new URL(req.url)
    const status = url.searchParams.get("status") || "pending"
    const limit = Math.min(parseInt(url.searchParams.get("limit") || "20"), 100)
    const offset = parseInt(url.searchParams.get("offset") || "0")

    const where: any = { tenantId: ctx.tenantId, roleId: "R5" }
    if (status !== "all") where.status = status

    const [proposals, total] = await Promise.all([
      db.aiActionProposal.findMany({
        where,
        select: {
          id: true, proposalType: true, title: true, description: true,
          status: true, autonomyTier: true, priority: true,
          estimatedReach: true, estimatedValuePaise: true, estimatedCostPaise: true,
          createdAt: true, approvedAt: true, executedAt: true, result: true,
        },
        orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
        take: limit,
        skip: offset,
      }),
      db.aiActionProposal.count({ where }),
    ])

    return NextResponse.json({ proposals, total, limit, offset })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
