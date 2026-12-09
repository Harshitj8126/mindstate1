import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCustomersByTier } from "@/lib/elec-erp/customer-crm-service"
export const runtime = "nodejs"

const querySchema = z.enum(["Bronze", "Silver", "Gold", "Platinum"])

// ─── GET /api/v1/electronics/customers/by-tier ────────────────────────────
// query: tier
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const tier = req.nextUrl.searchParams.get("tier")
  if (!tier) return errorResponse("Query parameter 'tier' is required (Bronze|Silver|Gold|Platinum)", 400)
  const parsed = querySchema.safeParse(tier)
  if (!parsed.success) return errorResponse("tier must be one of Bronze|Silver|Gold|Platinum", 422)
  try {
    const customers = await getCustomersByTier(ctx.tenant.id, parsed.data)
    return json({ tier: parsed.data, customers, total: customers.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch customers by tier", 422)
  }
}
