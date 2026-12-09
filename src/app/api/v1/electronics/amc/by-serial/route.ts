import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getAmcBySerial } from "@/lib/elec-erp/amc-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/amc/by-serial ─────────────────────────────────
// query: serialNumber
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const serialNumber = req.nextUrl.searchParams.get("serialNumber")
  if (!serialNumber) return errorResponse("Query parameter 'serialNumber' is required", 400)
  try {
    const contract = await getAmcBySerial(ctx.tenant.id, serialNumber)
    return json({ contract })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch AMC by serial", 422)
  }
}
