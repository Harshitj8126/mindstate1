import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { executeBroadcast } from "@/lib/elec-erp/bulk-wa-broadcast-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/bulk-wa-broadcasts/[id]/execute ────────────────
// MOCK: compute targetCount via getSegmentCustomers, set sendCount=targetCount,
// status='sent', sentAt=now, costIncurred=sendCount×0.5. (No real WhatsApp send.)
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await executeBroadcast(ctx.tenant.id, id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to execute broadcast", 422)
  }
}
