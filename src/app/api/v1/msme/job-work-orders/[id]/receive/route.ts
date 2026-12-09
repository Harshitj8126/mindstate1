import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { receiveMaterial } from "@/lib/msme-erp/job-work-service"
export const runtime = "nodejs"

const materialReceivedSchema = z.object({
  itemId: z.string(),
  qty: z.number(),
  condition: z.string(),
})

const schema = z.object({
  materialReceived: z.array(materialReceivedSchema),
  actualWastage: z.number().optional(),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const workOrder = await receiveMaterial(ctx.tenant.id, id, parsed.data as any)
    return json({ workOrder })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to receive material", 422)
  }
}
