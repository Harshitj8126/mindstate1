import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { findAvailableTechnician } from "@/lib/elec-erp/technician-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/technicians/find-available ─────────────────────
// query: speciality, zone, date, slot
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const speciality = sp.get("speciality")
  const zone = sp.get("zone")
  const date = sp.get("date")
  const slot = sp.get("slot")
  if (!speciality || !zone || !date) {
    return errorResponse("speciality, zone and date are required", 400)
  }
  try {
    const technicians = await findAvailableTechnician(ctx.tenant.id, {
      speciality,
      zone,
      preferredDate: new Date(date),
      preferredSlot: slot || "AM",
    })
    return json({ technicians })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to find available technician", 422)
  }
}
