import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { confirmOrder } from "@/lib/msme-erp/ecom-order-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const order = await confirmOrder(ctx.tenant.id, id)
    return json({ order })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to confirm order", 422)
  }
}
