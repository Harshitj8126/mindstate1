// Consumer initiates return
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { initiateReturn } from "@/lib/returns-refunds-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const ret = await initiateReturn({
      consumerId, orderId: id,
      items: body.items || [],
      returnReason: body.returnReason || "other",
      returnNotes: body.returnNotes,
      imageUrls: body.imageUrls,
    })
    return json({ return: ret }, 201)
  } catch (e: any) { return errorResponse(e.message, 400) }
}
