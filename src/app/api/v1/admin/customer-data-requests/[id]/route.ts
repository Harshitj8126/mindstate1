import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { fulfillCustomerDataRequest, rejectCustomerDataRequest } from "@/lib/retention-service"

export const runtime = "nodejs"
export const maxDuration = 60

// POST /api/v1/admin/customer-data-requests/[id]
// Owner-only. Fulfills or rejects a DPDP customer data request.
//   - Body { action: "fulfill", notes?: string } — for "delete" requests,
//     executes the deletion via deleteCustomerData with KB cascade. For
//     "export" requests, marks as fulfilled (owner is expected to have
//     already run /api/v1/customers/[id]/export + sent the bundle).
//   - Body { action: "reject", reason: string } — marks as rejected.
const bodySchema = z.object({
  action: z.enum(["fulfill", "reject"]),
  notes: z.string().max(500).optional(),
  reason: z.string().max(500).optional(),
}).refine((d) => d.action === "fulfill" || d.reason, {
  message: "reason is required when action is 'reject'",
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can fulfill customer data requests", 403)
  }
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  try {
    if (parsed.data.action === "fulfill") {
      const result = await fulfillCustomerDataRequest(ctx.tenant.id, id, ctx.user.id, parsed.data.notes)
      return json(result)
    } else {
      const result = await rejectCustomerDataRequest(ctx.tenant.id, id, ctx.user.id, parsed.data.reason || "Rejected by owner")
      return json(result)
    }
  } catch (e: any) {
    return errorResponse(e.message || "Failed to process request", 400)
  }
}
