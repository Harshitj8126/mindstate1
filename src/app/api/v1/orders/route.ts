// Merchant order list + detail
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const status = sp.get("status")
  const limit = Number(sp.get("limit") || 20)
  const offset = Number(sp.get("offset") || 0)

  let where: any = { tenantId: ctx.tenant.id }
  if (status === "active") {
    where.orderState = { notIn: ["completed", "cancelled_by_customer", "cancelled_by_merchant", "cancelled_by_system"] }
  } else if (status === "completed") {
    where.orderState = "completed"
  } else if (status === "cancelled") {
    where.orderState = { in: ["cancelled_by_customer", "cancelled_by_merchant", "cancelled_by_system"] }
  }

  const [rows, total] = await Promise.all([
    db.marketplaceOrder.findMany({ where, orderBy: { placedAt: "desc" }, take: limit, skip: offset }),
    db.marketplaceOrder.count({ where }),
  ])
  return json({ rows, total })
}
