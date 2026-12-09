import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { writeAdminAuditLog } from "@/lib/admin/audit-log-service"

// GET /api/v1/admin/dashboard/overview
export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)

  const [
    activeTenantsCount,
    trialTenantsCount,
    cancelledTenantsCount,
    pendingApprovals,
  ] = await Promise.all([
    db.tenant.count({ where: { status: "active" } }),
    db.tenant.count({ where: { status: { in: ["trialing", "active"] }, profileComplete: false } }),
    db.tenant.count({ where: { status: "cancelled" } }),
    db.billingAdjustment.count({ where: { status: "pending" } }),
  ])

  // MRR — sum of active subscriptions (mock for Phase 1, real in Phase 2)
  let mrr = 0
  try {
    const subscriptions = await db.subscription.findMany({
      where: { status: { in: ["active", "trialing"] } },
      select: { amount: true },
    })
    mrr = subscriptions.reduce((sum, s) => sum + (s.amount || 0), 0)
  } catch {}

  // Query volume (last 24h)
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000)
  let queryVolume24h = 0
  try {
    queryVolume24h = await db.analyticsEvent.count({ where: { createdAt: { gte: yesterday }, eventType: { startsWith: "query_" } } })
  } catch {}

  return adminJson({
    mrr,
    arr: mrr * 12,
    churnRate: activeTenantsCount > 0 ? (cancelledTenantsCount / (activeTenantsCount + cancelledTenantsCount)) * 100 : 0,
    trialToPaidConversion: 0, // Phase 2 will compute
    activeTenants: activeTenantsCount,
    trialTenants: trialTenantsCount,
    queryVolume24h,
    aiCost24h: 0, // Phase 3 will compute
    errorRate24h: 0, // Phase 4 will compute
    pendingApprovals,
    integrationStatus: [], // Phase 4 will populate
  })
}
