import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { computeCustomerLtv } from "@/lib/msme-erp/crm-msme-service"
import { db } from "@/lib/db"
export const runtime = "nodejs"

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    // Recompute LTV for every contact that has at least one paid invoice.
    const contacts = await db.universalInvoice.findMany({
      where: { tenantId: ctx.tenant.id, kind: "invoice", paymentStatus: "paid", customerId: { not: null } },
      select: { customerId: true },
      distinct: ["customerId"],
    })
    const recomputed: string[] = []
    for (const c of contacts) {
      if (c.customerId) {
        await computeCustomerLtv(ctx.tenant.id, c.customerId)
        recomputed.push(c.customerId)
      }
    }
    return json({ recomputedCount: recomputed.length, contactIds: recomputed })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to recompute LTV", 422)
  }
}
