import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { webhookHandler as onsitegoWebhook } from "@/lib/elec-erp/onsitego-service"
import { webhookHandler as gowarrantyWebhook } from "@/lib/elec-erp/gowarranty-service"
export const runtime = "nodejs"

const schema = z.object({
  partnerCode: z.string().min(1, "partnerCode is required"),
  policyId: z.string().optional(),
  partnerPolicyNo: z.string().optional(),
  event: z.string().min(1, "event is required"),
  status: z.string().optional(),
  signature: z.string().optional(),
})

// ─── POST /api/v1/electronics/ext-warranty-sales/webhook ───────────────────────
// PUBLIC — no auth (webhook receiver). Body: { partnerCode, policyId, event,
// signature }. Dispatches to the partner's webhookHandler.
//
// The warranty sale's id (passed as `policyId`) is a globally-unique cuid, so
// we look it up across tenants, then ensure the partnerCode on the partner
// record matches before invoking the partner-specific webhookHandler with the
// sale's tenantId.
export async function POST(req: NextRequest) {
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const d = parsed.data

  try {
    const sale = await db.elecExtWarrantySale.findFirst({
      where: {
        OR: [
          { id: d.policyId ?? "" },
          { partnerPolicyNo: d.partnerPolicyNo ?? "" },
        ],
      },
      include: { partner: { select: { partnerCode: true } } },
    })
    if (!sale) return errorResponse("Warranty sale not found", 404)
    if (!sale.partner) return errorResponse("Partner record missing for sale", 422)
    if (sale.partner.partnerCode !== d.partnerCode) {
      return errorResponse("partnerCode mismatch for sale", 422)
    }

    const payload = {
      policyId: d.policyId ?? sale.id,
      partnerPolicyNo: d.partnerPolicyNo ?? sale.partnerPolicyNo ?? undefined,
      event: d.event,
      status: d.status,
    }

    const code = d.partnerCode.toUpperCase()
    const result =
      code === "ONSITEGO"
        ? await onsitegoWebhook(sale.tenantId, payload, d.signature || "")
        : code === "GOWARRANTY"
          ? await gowarrantyWebhook(sale.tenantId, payload, d.signature || "")
          : null
    if (!result) return errorResponse(`Unsupported partnerCode: ${d.partnerCode}`, 422)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to process webhook", 422)
  }
}
