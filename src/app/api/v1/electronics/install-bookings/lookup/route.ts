import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getInstallByConfirmationCode } from "@/lib/elec-erp/install-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/install-bookings/lookup ────────────────────────
// getInstallByConfirmationCode (query: code)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const code = req.nextUrl.searchParams.get("code")
  if (!code) return errorResponse("Query parameter 'code' is required", 400)
  try {
    const booking = await getInstallByConfirmationCode(code)
    if (!booking) return errorResponse("Booking not found for code", 404)
    // Tenant guard: ensure the booking belongs to the caller's tenant.
    if (booking.tenantId !== ctx.tenant.id) return errorResponse("Booking not found for code", 404)
    return json({ booking })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to lookup install booking", 422)
  }
}
