import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import {
  createTransfer,
  listTransfers,
} from "@/lib/restaurant-erp/transfer-service"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── GET /api/v1/restaurant/transfers ─────────────────────────────────────────
// List inter-branch transfers. Query params:
//   ?fromBranchId=  ?toBranchId=  ?dateFrom=ISO  ?dateTo=ISO  ?limit=  ?offset=
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const sp = req.nextUrl.searchParams
  const filter: any = {}
  if (sp.get("fromBranchId")) filter.fromBranchId = sp.get("fromBranchId")
  if (sp.get("toBranchId")) filter.toBranchId = sp.get("toBranchId")
  if (sp.get("dateFrom")) filter.dateFrom = new Date(sp.get("dateFrom")!)
  if (sp.get("dateTo")) filter.dateTo = new Date(sp.get("dateTo")!)
  if (sp.get("limit")) filter.limit = parseInt(sp.get("limit")!, 10)
  if (sp.get("offset")) filter.offset = parseInt(sp.get("offset")!, 10)

  const result = await listTransfers(ctx.tenant.id, filter)
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}

// ─── POST /api/v1/restaurant/transfers ───────────────────────────────────────
const transferItemSchema = z.object({
  inventoryId: z.string().min(1),
  quantity: z.number().positive(),
  notes: z.string().optional(),
})

const transferSchema = z.object({
  fromBranchId: z.string().min(1),
  toBranchId: z.string().min(1),
  items: z.array(transferItemSchema).min(1),
  notes: z.string().optional(),
  createdBy: z.string().nullable().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = transferSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await createTransfer(ctx.tenant.id, parsed.data)
  if (!result.success) return errorResponse(result.error, 400)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "restaurant_inventory_transfer_created",
    properties: {
      transferId: result.data.id,
      fromBranchId: result.data.fromBranchId,
      toBranchId: result.data.toBranchId,
      itemCount: result.data.items.length,
    },
  })

  return json(result.data, 201)
}
