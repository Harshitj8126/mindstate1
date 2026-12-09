import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getConsolidatedInventory } from "@/lib/msme-erp/multi-branch-consolidation-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const productId = url.searchParams.get("productId") || undefined
  const branchIds = url.searchParams.get("branchIds") ? url.searchParams.get("branchIds")!.split(",") : undefined
  try {
    const result = await getConsolidatedInventory(ctx.tenant.id, { productId, branchIds })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch consolidated inventory", 422)
  }
}
