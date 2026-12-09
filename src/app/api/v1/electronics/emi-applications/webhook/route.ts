import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { webhookHandler as bajajWebhook } from "@/lib/elec-erp/bajaj-emi-service"
import { webhookHandler as hdfcWebhook } from "@/lib/elec-erp/hdfc-emi-service"
export const runtime = "nodejs"

const schema = z.object({
  partnerCode: z.enum(["BAJAJ", "HDFC"]),
  applicationId: z.string().min(1, "applicationId is required"),
  event: z.enum(["loan_approved", "loan_disbursed", "loan_rejected"]),
  signature: z.string().optional(),
  partnerApplicationNo: z.string().optional(),
  rejectionReason: z.string().optional(),
})

// ─── POST /api/v1/electronics/emi-applications/webhook ────────────────────────
// PUBLIC — no auth (webhook receiver). Body: { partnerCode, applicationId,
// event, signature }. Dispatches to the partner webhookHandler.
//
// NOTE: tenantId is resolved from the application's partner record — the
// webhook caller only supplies the applicationId. We look up the
// application across all tenants (the applicationId is globally unique as
// a cuid), then ensure the partnerCode on the partner record matches.
export async function POST(req: NextRequest) {
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const d = parsed.data

  try {
    // Look up the application across tenants (cuid is globally unique).
    const application = await db.elecEmiApplication.findUnique({
      where: { id: d.applicationId },
      include: { partner: { select: { partnerCode: true } } },
    })
    if (!application) return errorResponse("EMI application not found", 404)
    if (!application.partner) return errorResponse("Partner not configured for application", 422)
    if (application.partner.partnerCode !== d.partnerCode) {
      return errorResponse("partnerCode mismatch for application", 422)
    }

    const payload = {
      event: d.event,
      applicationId: d.applicationId,
      partnerApplicationNo: d.partnerApplicationNo,
      rejectionReason: d.rejectionReason,
    }

    const result =
      d.partnerCode === "BAJAJ"
        ? await bajajWebhook(application.tenantId, payload, d.signature || "")
        : await hdfcWebhook(application.tenantId, payload, d.signature || "")

    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to process webhook", 422)
  }
}
