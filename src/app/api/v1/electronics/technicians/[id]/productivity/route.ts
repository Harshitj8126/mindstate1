import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getTechnicianProductivity } from "@/lib/elec-erp/technician-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/technicians/[id]/productivity ──────────────────
// query: dateRange (dateFrom, dateTo)
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const sp = req.nextUrl.searchParams
  const dateFrom = sp.get("dateFrom") || sp.get("from")
  const dateTo = sp.get("dateTo") || sp.get("to")
  if (!dateFrom || !dateTo) return errorResponse("dateFrom and dateTo are required", 400)
  try {
    const productivity = await getTechnicianProductivity(ctx.tenant.id, id, {
      from: new Date(dateFrom),
      to: new Date(dateTo),
    })
    return json({ productivity })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch productivity", 422)
  }
}
