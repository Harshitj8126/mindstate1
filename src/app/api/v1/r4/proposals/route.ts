import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// GET /api/v1/r4/proposals — list R4's pending inventory proposals
//
// Returns AiActionProposal rows with roleId="R4" + status="pending", ordered
// by priority (desc) + createdAt (desc). The dashboard's Pending Proposals
// panel + R7's "show me proposals" WhatsApp command both call this route.

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const proposals = await db.aiActionProposal.findMany({
      where: { tenantId: ctx.tenantId, roleId: "R4", status: "pending" },
      orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
      take: 50,
    })
    return NextResponse.json({ proposals, total: proposals.length })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
