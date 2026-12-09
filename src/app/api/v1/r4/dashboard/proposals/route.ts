import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    const url = new URL(req.url)
    const status = url.searchParams.get("status") || "pending"
    const limit = Math.min(parseInt(url.searchParams.get("limit") || "20"), 100)
    const offset = parseInt(url.searchParams.get("offset") || "0")
    const where: any = { tenantId: ctx.tenantId, roleId: "R4" }
    if (status !== "all") where.status = status
    const [proposals, total] = await Promise.all([
      db.aiActionProposal.findMany({ where, orderBy: [{ priority: "desc" }, { createdAt: "desc" }], take: limit, skip: offset }),
      db.aiActionProposal.count({ where }),
    ])
    return NextResponse.json({ proposals, total, limit, offset })
  } catch (err: any) { return NextResponse.json({ error: String(err?.message||err).slice(0,200) }, { status: 500 }) }
}
