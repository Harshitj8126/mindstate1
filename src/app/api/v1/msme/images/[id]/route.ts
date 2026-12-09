import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { updateImage, deleteImage } from "@/lib/msme-erp/product-image-service"
export const runtime = "nodejs"

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  try {
    const image = await updateImage(ctx.tenant.id, id, body)
    return json({ image })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update image", 422)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    await deleteImage(ctx.tenant.id, id)
    return json({ ok: true })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to delete image", 422)
  }
}
