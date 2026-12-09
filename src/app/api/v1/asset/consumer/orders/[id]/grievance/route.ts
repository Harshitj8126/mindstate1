// Consumer files a grievance against a specific order (consumer auth via x-consumer-id)
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { fileGrievance } from "@/lib/grievance-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  // Get tenant from order
  const { db } = await import("@/lib/db")
  const order = await db.marketplaceOrder.findFirst({ where: { id, consumerId } })
  if (!order) return errorResponse("Order not found", 404)
  try {
    const grievance = await fileGrievance({
      consumerId,
      tenantId: order.tenantId,
      consumerName: body.consumerName || "Consumer",
      consumerPhone: body.consumerPhone || "",
      consumerEmail: body.consumerEmail,
      orderId: id,
      category: body.category || "other",
      description: body.description || "",
      attachmentUrls: body.attachmentUrls,
    })
    return json({ grievance }, 201)
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}
