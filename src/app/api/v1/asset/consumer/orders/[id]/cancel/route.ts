// Cancel order by consumer
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { cancelOrderByConsumer } from "@/lib/checkout-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    await cancelOrderByConsumer(consumerId, id, body.reason || "Cancelled by consumer")
    return json({ ok: true })
  } catch (e: any) { return errorResponse(e.message, 400) }
}
