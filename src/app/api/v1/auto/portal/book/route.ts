import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { bookServiceFromPortal } from "@/lib/auto-erp/customer-portal-service"
export const runtime = "nodejs"
const schema = z.object({ phone: z.string(), vehicleId: z.string(), date: z.string(), slot: z.string(), serviceType: z.string().optional() })
export async function POST(req: NextRequest) {
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid", 422)
  try { const result = await bookServiceFromPortal(parsed.data.phone, parsed.data.vehicleId, parsed.data.date, parsed.data.slot, parsed.data.serviceType)
    if (!result) return errorResponse("Vehicle not found for this phone number", 404)
    return json({ booking: result }, 201) }
  catch (e: any) { return errorResponse(e?.message || "Failed", 500) }
}
