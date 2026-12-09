import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { autoCreateDeliveryForOrder } from "@/lib/delivery-tracker"
import { db } from "@/lib/db"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/delivery/auto-create
// Body: { orderInvoiceNumber, dropAddress?, dropLat?, dropLng?, customerName?, customerPhone?, vehicleType? }
// If drop coordinates are missing, attempts to read them from the OrderEvent
// (we don't store drop coordinates on OrderEvent yet — caller must provide them).
// Returns the created DeliveryOrder, or null if no drop coordinates are available.
const schema = z.object({
  orderInvoiceNumber: z.string().min(1),
  dropAddress: z.string().optional(),
  dropLat: z.number().optional(),
  dropLng: z.number().optional(),
  customerName: z.string().optional(),
  customerPhone: z.string().optional(),
  vehicleType: z.enum(["two_wheeler", "three_wheeler", "tempo"]).optional(),
  packageInstructions: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  // Look up the OrderEvent for context
  const orderEvent = await db.orderEvent.findFirst({
    where: { tenantId: ctx.tenant.id, invoiceNumber: parsed.data.orderInvoiceNumber },
    select: { id: true, customerName: true, customerPhone: true, invoiceNumber: true },
  })
  if (!orderEvent) {
    return errorResponse("Order not found with that invoice number", 404)
  }

  // Look up the store directory for pickup coordinates
  const store = await db.storeDirectory.findFirst({
    where: { tenantId: ctx.tenant.id },
    select: { name: true, address: true, phone: true, latitude: true, longitude: true },
  })
  if (!store?.latitude || !store?.longitude) {
    return errorResponse(
      "Store location not configured. Set store latitude/longitude in Discovery first.",
      422
    )
  }

  const dropLat = parsed.data.dropLat
  const dropLng = parsed.data.dropLng
  if (dropLat == null || dropLng == null) {
    return errorResponse(
      "Drop coordinates (dropLat, dropLng) are required to request a delivery",
      422
    )
  }

  const delivery = await autoCreateDeliveryForOrder({
    tenantId: ctx.tenant.id,
    orderInvoiceNumber: orderEvent.invoiceNumber || parsed.data.orderInvoiceNumber,
    orderEventId: orderEvent.id,
    customerName: parsed.data.customerName || orderEvent.customerName,
    customerPhone: parsed.data.customerPhone || orderEvent.customerPhone,
    dropAddress: parsed.data.dropAddress,
    dropLat,
    dropLng,
    storeLat: store.latitude,
    storeLng: store.longitude,
    storeAddress: store.address || undefined,
    storeName: store.name || ctx.tenant.name,
    storePhone: store.phone || ctx.tenant.whatsappNumber || undefined,
    vehicleType: parsed.data.vehicleType,
    packageInstructions: parsed.data.packageInstructions,
  })

  if (!delivery) {
    return errorResponse("Failed to create delivery", 500)
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "delivery_requested",
    properties: {
      invoiceNumber: delivery.orderInvoiceNumber,
      porterOrderId: delivery.porterOrderId,
      fare: delivery.fare,
      pickupEta: delivery.pickupEta,
      dropEta: delivery.eta,
      vehicleType: delivery.vehicleType,
    },
  }).catch(() => {})

  return json({ delivery })
}
