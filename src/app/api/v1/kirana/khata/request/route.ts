import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { requestKhata, MIN_ONLINE_KHATA_LIMIT, MAX_ONLINE_KHATA_LIMIT } from "@/lib/kirana/khata-request-service"
import { z } from "zod"

// ─── POST /api/v1/kirana/khata/request ──────────────────────────────────────
// Customer-initiated khata request. Creates a KhataRequest row with
// status="pending". The shop owner reviews + approves/rejects from the
// dashboard.
//
// Body: {
//   customerId: string        — must belong to the authenticated tenant
//   customerPhone: string    — WhatsApp number for approval notification
//   customerName: string     — display name (kept on the request for audit)
//   requestedLimit: number   — ₹500 minimum, ₹50,000 maximum (online khata)
// }
//
// Returns: { request: KhataRequestRow }
//
// Gates (enforced by the service):
//   - tenant.khaataEnabled must be true
//   - tenant.businessType must be "retail"
//   - customer must exist + belong to this tenant
//   - customer.khaataStatus must NOT already be "active"
//   - customer must NOT already have a pending/approved request
//   - requestedLimit must be within [₹500, ₹50,000]
const schema = z.object({
  customerId: z.string().min(1),
  customerPhone: z.string().min(1),
  customerName: z.string().min(1),
  requestedLimit: z.number().positive(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  // Defense-in-depth: gate on retail + khaataEnabled at the API layer too,
  // so we can return a clear 403 (instead of a 500 from the service throwing).
  if (ctx.tenant.businessType !== "retail") {
    return errorResponse("Khata is only available for retail (kirana) businesses", 403)
  }
  // Note: the AuthContext's tenant select doesn't include khaataEnabled (it's
  // a Phase 1A field added after the AuthContext type was defined). The
  // service-layer gate (assertKhataEnabledForTenant) catches this. We don't
  // duplicate the check here to avoid an extra DB round-trip.

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  // Pre-validate requestedLimit range to give a friendlier 422 (instead of a
  // 500 from the service throwing).
  if (parsed.data.requestedLimit < MIN_ONLINE_KHATA_LIMIT) {
    return errorResponse(
      `requestedLimit must be at least ₹${MIN_ONLINE_KHATA_LIMIT} for online khata`,
      422
    )
  }
  if (parsed.data.requestedLimit > MAX_ONLINE_KHATA_LIMIT) {
    return errorResponse(
      `requestedLimit cannot exceed ₹${MAX_ONLINE_KHATA_LIMIT} for online khata`,
      422
    )
  }

  try {
    const request = await requestKhata({
      tenantId: ctx.tenant.id,
      customerId: parsed.data.customerId,
      customerPhone: parsed.data.customerPhone,
      customerName: parsed.data.customerName,
      requestedLimit: parsed.data.requestedLimit,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "khata_request_submitted",
      properties: {
        requestId: request.id,
        customerId: request.customerId,
        requestedLimit: request.requestedLimit,
      },
    }).catch(() => {})

    return json({ request }, 201)
  } catch (err: any) {
    const msg = err?.message || "Failed to submit khata request"
    // Distinguish "conflict" (duplicate / already-active) from "bad request"
    // (invalid input) from "forbidden" (khata disabled / non-retail).
    if (/already|duplicate|pending|approved/i.test(msg)) {
      return errorResponse(msg, 409)
    }
    if (/not enabled|retail only|not available/i.test(msg)) {
      return errorResponse(msg, 403)
    }
    if (/not found/i.test(msg)) {
      return errorResponse(msg, 404)
    }
    return errorResponse(msg, 400)
  }
}
