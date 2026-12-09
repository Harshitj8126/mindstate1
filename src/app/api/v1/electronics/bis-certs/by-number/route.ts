import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCertByNumber } from "@/lib/elec-erp/bis-cert-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/bis-certs/by-number ────────────────────────────
// Get a BIS cert by certNumber (globally unique, scoped by tenantId for safety).
// Query: certNumber.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const certNumber = sp.get("certNumber")
  if (!certNumber) return errorResponse("certNumber query param required", 422)
  try {
    const cert = await getCertByNumber(ctx.tenant.id, certNumber)
    if (!cert) return errorResponse("BIS cert not found for that number", 404)
    return json({ cert })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch BIS cert by number", 422)
  }
}
