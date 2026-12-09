import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createDelivery } from "@/lib/delivery-tracker"

export const runtime = "nodejs"
export const maxDuration = 30

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const { orderInvoiceNumber, pickup, drop, vehicleType } = body

  if (!orderInvoiceNumber || !pickup || !drop) {
    return errorResponse("orderInvoiceNumber, pickup, and drop are required", 422)
  }

  try {
    const delivery = await createDelivery({
      tenantId: ctx.tenant.id,
      orderInvoiceNumber,
      pickup: {
        lat: pickup.lat, lng: pickup.lng,
        address: pickup.address || "",
        contactName: pickup.contactName || ctx.user.name || "Store",
        contactPhone: pickup.contactPhone || ctx.tenant.whatsappNumber || "",
      },
      drop: {
        lat: drop.lat, lng: drop.lng,
        address: drop.address || "",
        contactName: drop.contactName || "Customer",
        contactPhone: drop.contactPhone || "",
      },
      vehicleType,
    })
    return json({ delivery })
  } catch (err: any) {
    console.error("[delivery/create] failed:", err?.message)
    return errorResponse(`Failed to create delivery: ${err?.message}`, 500)
  }
}
