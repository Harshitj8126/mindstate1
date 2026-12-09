import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { sendMessage } from "@/lib/whatsapp-service"
import { getTargetSegmentCustomers } from "@/lib/elec-erp/festival-broadcast-service"
export const runtime = "nodejs"

const schema = z.object({
  segment: z.string().min(1, "segment required"),
  messageTemplate: z.string().min(1, "messageTemplate required").max(1500),
  productIds: z.array(z.string()).optional(),
  scheduleAt: z.coerce.date().optional(),
})

// ─── POST /api/v1/electronics/bulk-whatsapp/send ────────────────────────────────
// Send a bulk WhatsApp broadcast to a target segment. Body:
//   { segment, messageTemplate, productIds?, scheduleAt? }
//
// Phase 2 sends the WhatsApp message inline to every phone in the segment
// (best-effort; production would queue via a worker). The broadcast job is
// recorded via AnalyticsEvent so /history can list it.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)

  // Resolve the segment to phone numbers.
  const segment = await getTargetSegmentCustomers(ctx.tenant.id, parsed.data.segment)
  if (segment.count === 0) {
    return json({ result: { sent: 0, failed: 0, total: 0, broadcastId: null } })
  }

  // Optional productIds — when provided, validate they belong to the tenant
  // so the broadcast record carries a clean catalog reference.
  let resolvedProducts: { id: string; name: string }[] = []
  if (parsed.data.productIds && parsed.data.productIds.length > 0) {
    resolvedProducts = await db.elecProduct.findMany({
      where: { id: { in: parsed.data.productIds }, tenantId: ctx.tenant.id },
      select: { id: true, name: true },
    })
  }

  let sent = 0
  let failed = 0
  const errors: string[] = []

  for (const phone of segment.phones) {
    try {
      const res = await sendMessage(phone, parsed.data.messageTemplate)
      if (res?.success) sent++
      else {
        failed++
        if (res?.error) errors.push(`${phone}: ${res.error}`)
      }
    } catch (err: any) {
      failed++
      errors.push(`${phone}: ${err?.message || String(err)}`)
    }
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "bulk_whatsapp_broadcast",
    properties: {
      segment: parsed.data.segment,
      messageTemplate: parsed.data.messageTemplate,
      productIds: resolvedProducts.map((p) => p.id),
      products: resolvedProducts.map((p) => ({ id: p.id, name: p.name })),
      scheduleAt: parsed.data.scheduleAt ? parsed.data.scheduleAt.toISOString() : null,
      totalSegmentSize: segment.count,
      sent,
      failed,
      errors: errors.slice(0, 50),
      sentAt: new Date().toISOString(),
    },
  })

  return json({
    result: {
      sent,
      failed,
      total: segment.count,
      resolvedProducts,
      errors: errors.slice(0, 50),
    },
  })
}
