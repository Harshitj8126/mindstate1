import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import { createTable, listTables } from "@/lib/restaurant-erp/table-service"

// ─── GET /api/v1/restaurant/tables ─────────────────────────────────────────────
// List tables with filters: branchId, status, section
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const branchId = req.nextUrl.searchParams.get("branchId")
  const status = req.nextUrl.searchParams.get("status")
  const section = req.nextUrl.searchParams.get("section")

  const filter: any = {}
  if (branchId) filter.branchId = branchId
  if (status) filter.status = status
  if (section) filter.section = section

  const tables = await listTables(ctx.tenant.id, filter)
  return json({ tables, total: tables.length })
}

// ─── POST /api/v1/restaurant/tables ────────────────────────────────────────────
const tableSchema = z.object({
  tableNumber: z.string().min(1, "Table number is required"),
  label: z.string().nullable().optional(),
  seats: z.number().int().min(1).optional(),
  shape: z.string().optional(), // rectangle|circle|square|booth
  positionX: z.number().nullable().optional(),
  positionY: z.number().nullable().optional(),
  width: z.number().nullable().optional(),
  height: z.number().nullable().optional(),
  branchId: z.string().nullable().optional(),
  section: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = tableSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const table = await createTable(ctx.tenant.id, parsed.data)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "restaurant_table_created",
    properties: { tableId: table.id, tableNumber: table.tableNumber },
  })

  return json({ table }, 201)
}
