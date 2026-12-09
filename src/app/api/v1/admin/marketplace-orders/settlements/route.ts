// Admin settlements — list + detail + retry
import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { db } from "@/lib/db"
import { retryFailedSettlement, getPlatformSettlementReport } from "@/lib/settlement-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "marketplace_orders", "read")
  const sp = req.nextUrl.searchParams
  const tenantId = sp.get("tenantId") || undefined
  const status = sp.get("status") || undefined
  const where: any = {}
  if (tenantId) where.tenantId = tenantId
  if (status) where.status = status

  const runs = await db.settlementRun.findMany({
    where, orderBy: { runDate: "desc" }, take: Number(sp.get("limit") || 50), skip: Number(sp.get("offset") || 0),
    include: { tenant: { select: { name: true } } },
  })
  const total = await db.settlementRun.count({ where })
  return adminJson({ rows: runs, total })
}

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "marketplace_orders", "write")
  const body = await req.json().catch(() => ({}))
  if (body.action === "retry" && body.settlementRunId) {
    const result = await retryFailedSettlement(body.settlementRunId)
    return adminJson(result)
  }
  if (body.action === "report") {
    const report = await getPlatformSettlementReport({ from: body.from ? new Date(body.from) : new Date(Date.now() - 30 * 86400000), to: body.to ? new Date(body.to) : new Date() })
    return adminJson(report)
  }
  return adminErrorResponse("Unknown action", 400)
}
