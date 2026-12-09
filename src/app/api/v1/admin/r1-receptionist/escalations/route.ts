import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext } from "@/lib/api-helpers"

export async function GET(req: Request) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const url = new URL(req.url)
  const status = url.searchParams.get("status") || "open"
  const statuses = status === "all"
    ? ["open", "owner_notified", "owner_responded", "resolved", "expired"]
    : status === "open"
      ? ["open", "owner_notified", "owner_responded"]
      : [status]

  const escalations = await db.aiEscalationLog.findMany({
    where: { tenantId: ctx.tenantId, status: { in: statuses } },
    orderBy: { createdAt: "desc" },
    take: 50,
  })
  return NextResponse.json({ escalations })
}
