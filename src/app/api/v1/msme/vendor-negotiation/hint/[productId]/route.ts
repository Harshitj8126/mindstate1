import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { negotiateHint } from "@/lib/msme-erp/vendor-negotiation-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ productId: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { productId } = await params
  try {
    const hint = await negotiateHint(ctx.tenant.id, productId)
    return json({ hint })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to generate negotiation hint", 422)
  }
}
