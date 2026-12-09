import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getBomDetail, updateBom } from "@/lib/msme-erp/bom-service"
export const runtime = "nodejs"

const componentSchema = z.object({
  itemId: z.string(),
  qty: z.number(),
  unitCost: z.number(),
})

const patchSchema = z.object({
  productId: z.string().optional(),
  name: z.string().optional(),
  components: z.array(componentSchema).optional(),
  labourCost: z.number().optional(),
  overheadCost: z.number().optional(),
})

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const bom = await getBomDetail(ctx.tenant.id, id)
    if (!bom) return errorResponse("BOM not found", 404)
    return json({ bom })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch BOM", 422)
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = patchSchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const bom = await updateBom(ctx.tenant.id, id, parsed.data as any)
    return json({ bom })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update BOM", 422)
  }
}
