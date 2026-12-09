import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { webhookHandler } from "@/lib/elec-erp/brand-service-api-service"
export const runtime = "nodejs"

const webhookSchema = z.object({
  brandCode: z.string().min(1, "brandCode is required"),
  brandRequestId: z.string().optional(),
  brandTicketNo: z.string().optional(),
  event: z.string().min(1, "event is required"),
  brandTicketStatus: z.string().optional(),
  engineerName: z.string().optional(),
  engineerPhone: z.string().optional(),
  scheduledAt: z.string().optional(),
  resolvedAt: z.string().optional(),
  resolutionNotes: z.string().optional(),
  partsUsed: z.string().optional(),
  warrantyCovered: z.boolean().optional(),
  customerPaidAmount: z.number().optional(),
  signature: z.string().optional(),
})

// ─── POST /api/v1/electronics/brand-service-requests/webhook ─────────────────
// PUBLIC — no auth. Brand service center pushes status updates here.
// tenantId is provided via query param (?tenantId=xxx) — the brand's portal is
// configured with the per-tenant webhook URL.
export async function POST(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const tenantId = sp.get("tenantId")
  if (!tenantId) return errorResponse("tenantId query param required", 422)

  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = webhookSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)

  // Signature verification is a stub — real deployment would HMAC-verify
  // against the brand config's apiWebhookSecret. We accept any signature.
  const signature = parsed.data.signature
  try {
    const result = await webhookHandler(tenantId, parsed.data.brandCode, parsed.data, signature)
    return json(result, 200)
  } catch (err: any) {
    return errorResponse(err?.message || "Webhook handler failed", 422)
  }
}
