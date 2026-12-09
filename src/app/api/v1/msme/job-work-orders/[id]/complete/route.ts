import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { completeJobWorkOrder } from "@/lib/msme-erp/job-work-service"
export const runtime = "nodejs"

const schema = z.object({
  finalJobCharges: z.number(),
  gstRate: z.number(),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await completeJobWorkOrder(ctx.tenant.id, id, parsed.data)
    return json(result, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to complete job work order", 422)
  }
}
