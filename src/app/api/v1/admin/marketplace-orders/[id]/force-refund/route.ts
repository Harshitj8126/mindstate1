// Admin force refund — bypass the normal RTO/return flow and refund an order
// immediately (audited). Used by the platform admin to resolve consumer
// complaints where the merchant has gone silent or the refund flow is stuck.
import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "marketplace_orders", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const { processRefund } = await import("@/lib/returns-refunds-service")
    const refund = await processRefund({
      orderId: id,
      refundAmountPaise: body.amountPaise || 0,
      refundType: "full",
      refundMethod: "source",
      reason: body.reason || "Admin force refund",
    })
    return adminJson({ refund })
  } catch (e: any) {
    return adminErrorResponse(e.message, 400)
  }
}
