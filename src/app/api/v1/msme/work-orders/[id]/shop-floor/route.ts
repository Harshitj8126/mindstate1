import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { logShopFloorEntry } from "@/lib/msme-erp/bom-service"
export const runtime = "nodejs"

const schema = z.object({
  operationName: z.string(),
  qtyIn: z.number(),
  qtyOut: z.number(),
  qtyWastage: z.number().optional(),
  operatorContactId: z.string().optional(),
  shiftStartTime: z.coerce.date(),
  shiftEndTime: z.coerce.date().optional(),
  durationMinutes: z.number().optional(),
  notes: z.string().optional(),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const entry = await logShopFloorEntry(ctx.tenant.id, { workOrderId: id, ...parsed.data } as any)
    return json({ entry }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to log shop floor entry", 422)
  }
}
