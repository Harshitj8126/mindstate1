import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { dispatchDeliveryOrder } from "@/lib/pharmacy-erp/delivery-service"
export const runtime = "nodejs"
const schema = z.object({ deliveryPartner: z.string() })
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try { const result = await dispatchDeliveryOrder(id, parsed.data.deliveryPartner); return json(result) }
  catch (err: any) { return errorResponse(err?.message || "Failed to dispatch", 422) }
}
