import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getFestivalSuggestions } from "@/lib/elec-erp/reports-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/reports/festival-suggestions ────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const dateParam = req.nextUrl.searchParams.get("date")
  try {
    const suggestions = await getFestivalSuggestions(
      ctx.tenant.id,
      dateParam ? new Date(dateParam) : new Date(),
    )
    return json({ suggestions })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch festival suggestions", 422)
  }
}
