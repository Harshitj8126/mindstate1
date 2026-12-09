import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { releaseSoftLock } from "@/lib/restaurant-erp/table-service"

// ─── POST /api/v1/restaurant/tables/[id]/release-lock ────────────────────────────
// Releases the soft-lock on a table. Idempotent — if the table is already
// open, no-ops. Does NOT release occupied/needs_bill tables (those require
// the order to be closed first — Phase 2 order pipeline).
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  try {
    const { table } = await releaseSoftLock(ctx.tenant.id, id)
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "restaurant_table_lock_released",
      properties: { tableId: id, status: table.status },
    })
    return json({ table })
  } catch (err: any) {
    return errorResponse(err.message || "Release failed", 404)
  }
}
