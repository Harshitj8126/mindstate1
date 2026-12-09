import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getDeliveryStatus } from "@/lib/pharmacy-erp/delivery-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const status = await getDeliveryStatus(id)
  if (!status) return errorResponse("Delivery order not found", 404)
  return json({ status })
}
