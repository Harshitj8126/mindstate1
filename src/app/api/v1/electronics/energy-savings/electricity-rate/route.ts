import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getDefaultElectricityRate } from "@/lib/elec-erp/energy-savings-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/energy-savings/electricity-rate ──────────────────
// Query: state. Returns { rate }
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const state = sp.get("state") || undefined
  try {
    const result = await getDefaultElectricityRate(ctx.tenant.id, state ?? null)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to get electricity rate", 422)
  }
}
