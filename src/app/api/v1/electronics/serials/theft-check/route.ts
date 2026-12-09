import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { checkTheft } from "@/lib/elec-erp/serial-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/serials/theft-check ─────────────────────────────
// query: imei
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const imei = req.nextUrl.searchParams.get("imei")
  if (!imei) return errorResponse("Query parameter 'imei' is required", 400)
  try {
    const result = await checkTheft(ctx.tenant.id, imei)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to check theft", 422)
  }
}
