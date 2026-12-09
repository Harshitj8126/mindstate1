import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import {
  updateTable,
  updateTableStatus,
  type TableStatus,
} from "@/lib/restaurant-erp/table-service"

// ─── GET /api/v1/restaurant/tables/[id] ──────────────────────────────────────────
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const table = await db.restTable.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!table) return errorResponse("Table not found", 404)
  return json({ table })
}

// ─── PATCH /api/v1/restaurant/tables/[id] ───────────────────────────────────────
// Two responsibilities:
//   1. Update static table properties (number, label, seats, shape, position,
//      section, isActive).
//   2. Update status (when body.status is provided). Status transitions are
//      validated by updateTableStatus — e.g. can't set "occupied" without
//      currentOrderId, can't set "reserved" via PATCH (use soft-lock endpoint).
const patchSchema = z.object({
  tableNumber: z.string().optional(),
  label: z.string().nullable().optional(),
  seats: z.number().int().min(1).optional(),
  shape: z.string().optional(),
  positionX: z.number().nullable().optional(),
  positionY: z.number().nullable().optional(),
  width: z.number().nullable().optional(),
  height: z.number().nullable().optional(),
  branchId: z.string().nullable().optional(),
  section: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
  status: z.string().optional(), // open|occupied|needs_bill|cleaning (NOT reserved)
  currentOrderId: z.string().nullable().optional(),
})

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const { status, currentOrderId, ...staticUpdate } = parsed.data

  let table: any
  if (status) {
    try {
      table = await updateTableStatus(ctx.tenant.id, id, status as TableStatus, {
        currentOrderId: currentOrderId ?? undefined,
        actorId: ctx.user.id,
      })
    } catch (err: any) {
      return errorResponse(err.message || "Status update failed", 422)
    }
  } else {
    try {
      table = await updateTable(ctx.tenant.id, id, staticUpdate)
    } catch (err: any) {
      return errorResponse(err.message || "Update failed", 404)
    }
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "restaurant_table_updated",
    properties: {
      tableId: id,
      statusChanged: !!status,
      newStatus: status ?? null,
    },
  })

  return json({ table })
}
