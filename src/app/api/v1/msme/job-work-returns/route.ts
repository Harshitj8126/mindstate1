import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createJobWorkReturn } from "@/lib/msme-erp/job-work-service"
export const runtime = "nodejs"

const materialReturnedSchema = z.object({
  itemId: z.string(),
  qty: z.number(),
  condition: z.string(),
})

const schema = z.object({
  jobWorkOrderId: z.string(),
  materialReturned: z.array(materialReturnedSchema),
  deductionAmount: z.number().optional(),
  notes: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const jobWorkReturn = await createJobWorkReturn(ctx.tenant.id, parsed.data as any)
    return json({ jobWorkReturn }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create job work return", 422)
  }
}
