import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { setPrimaryImage } from "@/lib/msme-erp/product-image-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; imageId: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id: productId, imageId } = await params
  try {
    await setPrimaryImage(ctx.tenant.id, productId, imageId)
    return json({ ok: true })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to set primary image", 422)
  }
}
