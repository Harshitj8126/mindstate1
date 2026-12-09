import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/leases/[id]/rent-schedule — list CrmRentSchedule for a lease
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  // Verify lease belongs to tenant
  const lease = await db.crmLease.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!lease) return errorResponse("Lease not found", 404)

  const schedule = await db.crmRentSchedule.findMany({
    where: { leaseId: id },
    orderBy: [{ year: "asc" }, { month: "asc" }],
  })

  // Summary metrics
  const total = schedule.reduce((s, r) => s + r.amount, 0)
  const paid = schedule.filter((r) => r.status === "paid").reduce((s, r) => s + r.amount, 0)
  const pending = schedule.filter((r) => r.status === "pending").reduce((s, r) => s + r.amount, 0)
  const overdueCount = schedule.filter((r) => r.status === "overdue").length

  return json({
    leaseId: id,
    rentSchedule: schedule,
    count: schedule.length,
    summary: {
      totalAmount: Math.round(total * 100) / 100,
      paidAmount: Math.round(paid * 100) / 100,
      pendingAmount: Math.round(pending * 100) / 100,
      overdueCount,
    },
  })
}
