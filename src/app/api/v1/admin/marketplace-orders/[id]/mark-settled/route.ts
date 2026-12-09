// Admin mark an order as settled (manual override of the settlement cron).
// Flips settlementStatus → "settled" + records the settlement date. Used when
// the admin has reconciled the order out-of-band (e.g. wire transfer) and
// needs the dashboard to stop showing it as "pending settlement".
import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { db } from "@/lib/db"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "marketplace_orders", "write")
  const { id } = await params
  await db.marketplaceOrder.update({
    where: { id },
    data: { settlementStatus: "settled", settlementDate: new Date() },
  })
  return adminJson({ ok: true })
}
