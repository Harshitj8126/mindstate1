import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { getOnboardingState } from "@/lib/restaurant-erp/onboarding-service"

// ─── GET /api/v1/restaurant/onboarding ───────────────────────────────────────
// Returns the current onboarding state for the authenticated tenant's
// restaurant module — which steps are complete, fullyComplete flag, and a
// per-step description used by the frontend onboarding wizard.
//
// Auth: requires a restaurant-tenant token (businessType === "restaurant").
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant onboarding is only available for restaurant businesses",
      403
    )
  }

  const state = await getOnboardingState(ctx.tenant.id)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "restaurant_onboarding_state_viewed",
    properties: { fullyComplete: state.fullyComplete },
  }).catch(() => {})

  return json({ onboarding: state })
}
