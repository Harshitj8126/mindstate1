import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { checkPreApproved as bajajCheck } from "@/lib/elec-erp/bajaj-emi-service"
import { checkPreApproved as hdfcCheck } from "@/lib/elec-erp/hdfc-emi-service"
export const runtime = "nodejs"

const schema = z.object({
  partnerCode: z.enum(["BAJAJ", "HDFC"]),
  customerPhone: z.string().min(10, "customerPhone is required"),
  amount: z.number().min(0),
})

// ─── POST /api/v1/electronics/emi-applications/check-preapproved ─────────────
// Dispatches to bajaj or hdfc service based on partnerCode. Returns
// { isPreApproved, preApprovedAmount, ratePct }.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const d = parsed.data

  // Ensure the partner is configured + active for this tenant.
  const partner = await db.elecEmiPartner.findFirst({
    where: { tenantId: ctx.tenant.id, partnerCode: d.partnerCode, isActive: true },
    select: { id: true },
  })
  if (!partner) return errorResponse(`Partner ${d.partnerCode} not configured for tenant`, 404)

  try {
    const result =
      d.partnerCode === "BAJAJ"
        ? await bajajCheck(ctx.tenant.id, d.customerPhone, d.amount)
        : await hdfcCheck(ctx.tenant.id, d.customerPhone, d.amount)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to check pre-approved status", 422)
  }
}
