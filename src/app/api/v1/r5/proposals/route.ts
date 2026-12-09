import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

// GET /api/v1/r5/proposals — list R5's pending marketing proposals

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const proposals = await db.aiActionProposal.findMany({
      where: { tenantId: ctx.tenantId, roleId: "R5", status: "pending" },
      orderBy: { createdAt: "desc" },
      take: 20,
    })
    return NextResponse.json({ proposals, total: proposals.length })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
