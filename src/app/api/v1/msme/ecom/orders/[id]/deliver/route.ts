import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { markDelivered } from "@/lib/msme-erp/ecom-order-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const order = await markDelivered(ctx.tenant.id, id)
    return json({ order })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to mark order as delivered", 422)
  }
}
