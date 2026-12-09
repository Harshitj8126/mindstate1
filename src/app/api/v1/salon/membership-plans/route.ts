import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/membership-plans — list all membership plans for the salon
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const plans = await db.salonMembershipPlan.findMany({
    where: { tenantId: ctx.tenant.id, isActive: true },
    orderBy: { price: "asc" },
  })
  return json({ plans, count: plans.length })
}
