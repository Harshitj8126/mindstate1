import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getOrCreateCard } from "@/lib/elec-erp/loyalty-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/loyalty/card/[phone] ───────────────────────────────
// Get (or create if missing) the loyalty card for a customer phone.
export async function GET(req: NextRequest, { params }: { params: Promise<{ phone: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { phone } = await params
  try {
    const card = await getOrCreateCard(ctx.tenant.id, phone)
    return json({ card })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch loyalty card", 422)
  }
}
