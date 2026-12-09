import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createInstallBooking, getInstallBookings } from "@/lib/elec-erp/install-service"
export const runtime = "nodejs"

const createSchema = z.object({
  saleId: z.string().min(1, "saleId is required"),
  productId: z.string().optional(), // derived from sale if not provided
  serialId: z.string().optional().nullable(),
  customerName: z.string().optional(),
  customerPhone: z.string().optional(),
  customerAddress: z.string().optional(),
  customerZone: z.string().optional().nullable(),
  preferredDate: z.coerce.date(),
  preferredSlot: z.string().min(1, "preferredSlot is required"),
})

// ─── POST /api/v1/electronics/install-bookings ────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const booking = await createInstallBooking(ctx.tenant.id, {
      saleId: parsed.data.saleId,
      serialId: parsed.data.serialId,
      customerName: parsed.data.customerName,
      customerPhone: parsed.data.customerPhone,
      customerAddress: parsed.data.customerAddress,
      customerZone: parsed.data.customerZone,
      preferredDate: parsed.data.preferredDate,
      preferredSlot: parsed.data.preferredSlot,
    })
    return json({ booking }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create install booking", 422)
  }
}

// ─── GET /api/v1/electronics/install-bookings ──────────────────────────────
// list (filter: status, technicianId, dateRange, customerPhone, page, pageSize)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = parseInt(sp.get("page") || "1", 10) || 1
  const pageSize = parseInt(sp.get("pageSize") || "20", 10) || 20
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  try {
    const result = await getInstallBookings(ctx.tenant.id, {
      status: sp.get("status") || undefined,
      technicianId: sp.get("technicianId") || undefined,
      customerPhone: sp.get("customerPhone") || undefined,
      dateRange: (dateFrom || dateTo)
        ? { from: dateFrom ? new Date(dateFrom) : undefined, to: dateTo ? new Date(dateTo) : undefined }
        : undefined,
      page,
      pageSize,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list install bookings", 422)
  }
}
