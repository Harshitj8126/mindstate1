import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createJobWorkOrder, getJobWorkOrders } from "@/lib/msme-erp/job-work-service"
export const runtime = "nodejs"

const materialIssuedSchema = z.object({
  itemId: z.string(),
  qty: z.number(),
  unit: z.string(),
  valuation: z.number(),
})

const schema = z.object({
  jobWorkerSupplierId: z.string().optional(),
  jobWorkerName: z.string(),
  jobWorkerUdyam: z.string().optional(),
  materialIssued: z.array(materialIssuedSchema),
  wastageAllowed: z.number().optional(),
  jobCharges: z.number(),
  formType: z.string().optional(),
  challanNumber: z.string().optional(),
  notes: z.string().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const filter: any = {}
  const status = url.searchParams.get("status")
  if (status) filter.status = status
  const supplierId = url.searchParams.get("supplierId")
  if (supplierId) filter.supplierId = supplierId
  try {
    const workOrders = await getJobWorkOrders(ctx.tenant.id, filter)
    return json({ workOrders })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list job work orders", 422)
  }
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const workOrder = await createJobWorkOrder(ctx.tenant.id, parsed.data as any)
    return json({ workOrder }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create job work order", 422)
  }
}
