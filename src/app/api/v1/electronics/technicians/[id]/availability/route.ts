import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getAvailability } from "@/lib/elec-erp/technician-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/technicians/[id]/availability ───────────────────
// query: startDate, endDate
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const sp = req.nextUrl.searchParams
  const startDate = sp.get("startDate")
  const endDate = sp.get("endDate")
  if (!startDate || !endDate) return errorResponse("startDate and endDate are required", 400)
  try {
    const days = await getAvailability(ctx.tenant.id, id, {
      from: new Date(startDate),
      to: new Date(endDate),
    })
    return json({ days })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch availability", 422)
  }
}
