import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getKhataStatus } from "@/lib/kirana/khata-request-service"

// ─── GET /api/v1/kirana/khata/status?customerId= ─────────────────────────────
// Returns the customer's current khata state. Used by:
//   - The customer-facing R1 chatbot ("what's my khata balance?")
//   - The storefront checkout flow (decide whether to show "Khata" payment)
//   - The dashboard customer detail panel
//
// Query: { customerId: string }
//
// Returns: KhataStatusResult = {
//   status: "none" | "active" | "suspended" | "overdue",
//   khaataBalance: number,
//   creditLimit: number,
//   availableCredit: number,
//   khaataEnabled: boolean  // whether the tenant has khata enabled at all
// }
//
// Note: this route is intentionally permissive — it returns khaataEnabled=false
// + status="none" for a tenant that has khata disabled, instead of throwing.
// (The customer should be able to ask "what's my khata status?" without
// erroring out.)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const customerId = req.nextUrl.searchParams.get("customerId")
  if (!customerId) {
    return errorResponse("Missing required query param 'customerId'", 400)
  }

  try {
    const status = await getKhataStatus({
      tenantId: ctx.tenant.id,
      customerId,
    })
    return json(status, 200)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch khata status", 500)
  }
}
