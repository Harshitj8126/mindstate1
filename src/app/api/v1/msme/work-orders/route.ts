import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createWorkOrder, getWorkOrders } from "@/lib/msme-erp/bom-service"
export const runtime = "nodejs"

const schema = z.object({
  bomId: z.string(),
  plannedQty: z.number(),
  branchId: z.string().optional(),
  startDate: z.coerce.date(),
  dueDate: z.coerce.date().optional(),
  notes: z.string().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const filter: any = {}
  const status = url.searchParams.get("status")
  if (status) filter.status = status
  const bomId = url.searchParams.get("bomId")
  if (bomId) filter.bomId = bomId
  const branchId = url.searchParams.get("branchId")
  if (branchId) filter.branchId = branchId
  try {
    const workOrders = await getWorkOrders(ctx.tenant.id, filter)
    return json({ workOrders })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list work orders", 422)
  }
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const workOrder = await createWorkOrder(ctx.tenant.id, parsed.data as any)
    return json({ workOrder }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create work order", 422)
  }
}
