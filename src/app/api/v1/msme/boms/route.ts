import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createBom, getBoms } from "@/lib/msme-erp/bom-service"
export const runtime = "nodejs"

const componentSchema = z.object({
  itemId: z.string(),
  qty: z.number(),
  unitCost: z.number(),
})

const schema = z.object({
  productId: z.string(),
  name: z.string(),
  components: z.array(componentSchema),
  labourCost: z.number().optional(),
  overheadCost: z.number().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const productId = url.searchParams.get("productId") || undefined
  try {
    const boms = await getBoms(ctx.tenant.id, productId)
    return json({ boms })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list BOMs", 422)
  }
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const bom = await createBom(ctx.tenant.id, parsed.data as any)
    return json({ bom }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create BOM", 422)
  }
}
