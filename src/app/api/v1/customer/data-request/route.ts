import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { submitCustomerDataRequest } from "@/lib/retention-service"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/customer/data-request
// PUBLIC (NO AUTH). A customer submits a DPDP right-to-access or
// right-to-be-forgotten request. They provide their phone or email + the
// request type. We hash the identifier + look up matching Contacts across
// all tenants. For each match, we create a CustomerDataRequest row + the
// business owner is notified in their admin console.
//
// If NO Contact matches the identifier, we still return success (the DPDP
// "don't confirm or deny" pattern) — the customer doesn't learn whether
// their data exists.
//
// The owner then uses the Phase 10 /api/v1/customers/[id]/export + DELETE
// endpoints to fulfill the request. The customer does NOT get direct
// deletion access — the owner (data fiduciary) reviews each request.
const bodySchema = z.object({
  phone: z.string().min(8).optional(),
  email: z.string().email().optional(),
  requestType: z.enum(["export", "delete"]),
}).refine((d) => d.phone || d.email, {
  message: "Either phone or email is required",
})

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  try {
    const result = await submitCustomerDataRequest(parsed.data)
    return json({
      success: true,
      status: result.status,
      message: result.status === "submitted_no_match"
        ? "Your request has been submitted. If we have your data, the business will contact you within 30 days."
        : "Your request has been submitted. The business will process it within 30 days.",
    })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to submit request", 400)
  }
}
