import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { checkBrandTicketStatus } from "@/lib/elec-erp/brand-service-api-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/brand-service-requests/[id]/check-status ────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const updated = await checkBrandTicketStatus(ctx.tenant.id, id)
    return json({ request: updated })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to check brand ticket status", 422)
  }
}
