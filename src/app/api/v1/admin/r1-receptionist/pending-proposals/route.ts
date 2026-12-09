import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext } from "@/lib/api-helpers"

export async function GET(req: Request) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const proposals = await db.aiActionProposal.findMany({
    where: { tenantId: ctx.tenantId, roleId: "R1", status: "pending" },
    orderBy: { createdAt: "desc" },
    take: 50,
  })
  return NextResponse.json({ proposals })
}
