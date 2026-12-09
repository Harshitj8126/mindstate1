import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { getReturnById, deleteReturn } from "@/lib/kirana-returns"

// ─── GET /api/v1/kirana/returns/[id] ──────────────────────────────────────────
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const returnRecord = await getReturnById(ctx.tenant.id, id)
  if (!returnRecord) return errorResponse("Return not found", 404)

  let parsedItems: unknown[] = []
  try {
    parsedItems = JSON.parse(returnRecord.items || "[]")
  } catch {
    parsedItems = []
  }

  return json({ returnRecord: { ...returnRecord, parsedItems } })
}

// ─── DELETE /api/v1/kirana/returns/[id] ───────────────────────────────────────
// Fully reverse a return (re-reverse inventory, restore invoice totals,
// reverse customer ledger credit if any). Use only for genuine mistakes — for
// partial corrections, create a new return instead.
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  try {
    const result = await deleteReturn(ctx.tenant.id, id, ctx.user.id)
    if (!result.reversed) {
      return errorResponse("Return could not be reversed", 409)
    }

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_return_reversed",
        returnId: id,
        reversedStockItems: result.reversedStockItems.length,
      },
    }).catch(() => {})

    return json({ ...result, reversed: true })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to delete return", 500)
  }
}
