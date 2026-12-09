import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { cancelDeliveryOrder } from "@/lib/pharmacy-erp/delivery-service"
export const runtime = "nodejs"
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try { await cancelDeliveryOrder(id); return json({ success: true }) }
  catch (err: any) { return errorResponse(err?.message || "Failed to cancel", 422) }
}
