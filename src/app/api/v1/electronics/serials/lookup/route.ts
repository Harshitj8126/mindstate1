import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getSerialByNumber, getSerialByImei } from "@/lib/elec-erp/serial-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/serials/lookup ──────────────────────────────────
// getSerialByNumber (query: serialNumber | imei)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const serialNumber = sp.get("serialNumber")
  const imei = sp.get("imei")
  if (!serialNumber && !imei) return errorResponse("Query parameter 'serialNumber' or 'imei' is required", 400)
  try {
    const serial = serialNumber
      ? await getSerialByNumber(ctx.tenant.id, serialNumber)
      : await getSerialByImei(ctx.tenant.id, imei!)
    if (!serial) return json({ found: false, serial: null }, 404)
    return json({ found: true, serial })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to lookup serial", 422)
  }
}
