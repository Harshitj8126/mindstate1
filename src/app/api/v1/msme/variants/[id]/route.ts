import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { updateVariant, deleteVariant } from "@/lib/msme-erp/product-variant-service"
export const runtime = "nodejs"

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  try {
    const variant = await updateVariant(ctx.tenant.id, id, body)
    return json({ variant })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update variant", 422)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    await deleteVariant(ctx.tenant.id, id)
    return json({ ok: true })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to delete variant", 422)
  }
}
