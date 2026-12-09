import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// GET /api/v1/r6/proposals — list R6's pending back-office proposals

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const url = new URL(req.url)
    const status = url.searchParams.get("status") || "pending"
    const limit = Math.min(parseInt(url.searchParams.get("limit") || "20"), 100)
    const offset = parseInt(url.searchParams.get("offset") || "0")

    const proposals = await db.aiActionProposal.findMany({
      where: { tenantId: ctx.tenantId, roleId: "R6", status },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    })
    const total = await db.aiActionProposal.count({ where: { tenantId: ctx.tenantId, roleId: "R6", status } })
    return NextResponse.json({ proposals, total, limit, offset })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
