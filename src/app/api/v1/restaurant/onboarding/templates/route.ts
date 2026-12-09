import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listCuisineTemplateSummaries } from "@/lib/restaurant-erp/cuisine-templates"

// ─── GET /api/v1/restaurant/onboarding/templates ─────────────────────────────
// Returns a lightweight summary of all 6 cuisine templates — slug, name,
// description, menu-item count, inventory-item count.
//
// The frontend template-picker (step 2 of the onboarding wizard) uses this
// to render the 6 cards without loading the full template JSON. The full
// template is fetched by completeStep2 server-side (not via this route) so
// the client never sees ingredient placeholders.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant onboarding is only available for restaurant businesses",
      403
    )
  }

  const summaries = listCuisineTemplateSummaries()
  return json({ templates: summaries, total: summaries.length })
}
