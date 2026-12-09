import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { compareSupplierPrices } from "@/lib/msme-erp/vendor-negotiation-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ productId: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { productId } = await params
  const url = new URL(req.url)
  const topNParam = url.searchParams.get("topN")
  const topN = topNParam ? parseInt(topNParam) : 5
  try {
    const suppliers = await compareSupplierPrices(ctx.tenant.id, productId, topN)
    return json({ suppliers })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to compare supplier prices", 422)
  }
}
