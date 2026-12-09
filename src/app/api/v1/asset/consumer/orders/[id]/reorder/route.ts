// Consumer reorder
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { reorder } from "@/lib/reorder-service"
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const { id } = await params
  try { const result = await reorder(id, consumerId); return json(result, 201) }
  catch (e: any) { return errorResponse(e.message, 400) }
}
