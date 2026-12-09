import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { captureIndustryEntity, isSupportedIndustry } from "@/lib/industry-capture"

// ─── POST /api/v1/capture ─────────────────────────────────────────────────────
// Unified industry-specific AI lead-capture endpoint. Auto-detects the
// authenticated tenant's businessType and runs the appropriate LLM extraction
// pipeline against the conversation, then creates / updates the industry
// entity (RestReservation | MedPrescription | ElecServiceRequest |
// SalonAppointment | | TravelBooking | AutoJobCard |
// KiranaLoyaltyCustomer | CrmLead).
//
// Body: { conversationId: string, autoCapture?: boolean }
//
// Response:
//   200 — { entity, intentScore, captured, updated, businessType }
//   201 — same shape when a new entity was just captured
//   200 — { entity: null, reason, businessType } when no lead data was found
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const businessType = ctx.tenant.businessType
  if (!isSupportedIndustry(businessType)) {
    return errorResponse(
      `Industry capture is not supported for business type "${businessType}". ` +
        `Supported: restaurant, medical_store, salon, travel, auto_service, retail, electronics, real_estate.`,
      400
    )
  }

  const body = await req.json().catch(() => ({}))
  const conversationId = (body as { conversationId?: string }).conversationId
  const autoCapture = (body as { autoCapture?: boolean }).autoCapture || false

  if (!conversationId || typeof conversationId !== "string") {
    return errorResponse("conversationId required", 422)
  }

  const result = await captureIndustryEntity({
    conversationId,
    tenantId: ctx.tenant.id,
    businessType,
    businessName: ctx.tenant.name,
    autoCapture,
  })

  if (!result.entity) {
    return json({
      entity: null,
      intentScore: result.intentScore,
      captured: false,
      updated: false,
      reason: result.reason || "No industry data found in conversation",
      businessType,
    })
  }

  return json(result, result.captured ? 201 : 200)
}

// ─── GET /api/v1/capture ──────────────────────────────────────────────────────
// Quick capability self-describe — useful for dashboard UI to know whether the
// current tenant's businessType is supported by industry capture.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const businessType = ctx.tenant.businessType
  return json({
    businessType,
    supported: isSupportedIndustry(businessType),
    entityModel: ENTITY_MODEL_BY_BUSINESS_TYPE[businessType] || null,
  })
}

const ENTITY_MODEL_BY_BUSINESS_TYPE: Record<string, string> = {
  restaurant: "RestReservation",
  medical_store: "MedPrescription",
  electronics: "ElecServiceRequest",
  salon: "SalonAppointment",
  travel: "TravelBooking",
  auto_service: "AutoJobCard",
  retail: "Customer",
  real_estate: "CrmLead",
}
