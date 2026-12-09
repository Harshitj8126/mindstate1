import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { transferStock } from "@/lib/elec-erp/branch-service"
export const runtime = "nodejs"

const schema = z.object({
  fromBranchId: z.string().min(1, "fromBranchId is required"),
  toBranchId: z.string().min(1, "toBranchId is required"),
  productId: z.string().min(1, "productId is required"),
  serialIds: z.array(z.string().min(1)).min(1, "at least one serialId is required"),
  notes: z.string().optional(),
})

// ─── POST /api/v1/electronics/branches/transfer-stock ──────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await transferStock(ctx.tenant.id, {
      ...parsed.data,
      createdBy: ctx.user.id,
    })
    return json(result, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to transfer stock", 422)
  }
}
