import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  generateInvoice,
  sendInvoiceViaWhatsApp,
  sendInvoiceViaEmail,
} from "@/lib/restaurant-erp/pos-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── GET /api/v1/restaurant/pos/invoice/[orderId] ─────────────────────────────
// Regenerate the invoice PDF for an already-checked-out order (reprint / re-send).
export async function GET(
  req: NextRequest,
  ctxUrl: { params: Promise<{ orderId: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant module is only available for restaurant businesses",
      403,
    )
  }

  const { orderId } = await ctxUrl.params
  const result = await generateInvoice(ctx.tenant.id, orderId)
  if (!result.success) {
    if (result.error.includes("not found")) return errorResponse(result.error, 404)
    return errorResponse(result.error, 400)
  }
  return json(result.data, 200)
}

// ─── POST /api/v1/restaurant/pos/invoice/[orderId] ────────────────────────────
// Send the invoice PDF via WhatsApp or email. Body: { channel: "whatsapp"|"email", phone?, email? }
const sendSchema = z.object({
  channel: z.enum(["whatsapp", "email"]),
  phone: z.string().optional(),
  email: z.string().email().optional(),
})

export async function POST(
  req: NextRequest,
  ctxUrl: { params: Promise<{ orderId: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant module is only available for restaurant businesses",
      403,
    )
  }

  const { orderId } = await ctxUrl.params
  const body = await req.json().catch(() => ({}))
  const parsed = sendSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  let result
  if (parsed.data.channel === "whatsapp") {
    result = await sendInvoiceViaWhatsApp(
      ctx.tenant.id,
      orderId,
      parsed.data.phone,
    )
  } else {
    result = await sendInvoiceViaEmail(
      ctx.tenant.id,
      orderId,
      parsed.data.email,
    )
  }
  if (!result.success) {
    return errorResponse(result.error, 400)
  }
  return json(result.data, 200)
}
