import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

const bookingSchema = z.object({
  vehicleId: z.string().min(1),
  packageId: z.string().optional(),
  customerName: z.string().min(1),
  customerPhone: z.string().min(6),
  serviceType: z.enum(["periodic", "repair", "accident", "warranty", "custom"]),
  scheduledDate: z.string(),
  scheduledSlot: z.string(),
  notes: z.string().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const sp = req.nextUrl.searchParams
  const result = await svc.listBookings(ctx.tenant.id, {
    status: sp.get("status") || undefined,
    customerPhone: sp.get("customerPhone") || undefined,
    vehicleId: sp.get("vehicleId") || undefined,
    date: sp.get("date") || undefined,
    from: sp.get("from") || undefined,
    to: sp.get("to") || undefined,
    search: sp.get("search") || undefined,
    limit: sp.get("limit") ? Number(sp.get("limit")) : 100,
    skip: sp.get("skip") ? Number(sp.get("skip")) : 0,
  })
  return json(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const body = await req.json().catch(() => ({}))
  const parsed = bookingSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const booking = await svc.createBooking(ctx.tenant.id, parsed.data)
    return json({ booking }, 201)
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}
