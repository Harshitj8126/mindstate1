import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import { markLicenseRenewed } from "@/lib/restaurant-erp/compliance-service"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── POST /api/v1/restaurant/compliance/licenses/[id]/renew ────────────────
// Body: { newValidUntil: ISO datetime }
// Extends the license, resets reminderStatus, reschedules reminder jobs.
const renewSchema = z.object({
  newValidUntil: z.string().datetime("newValidUntil must be an ISO datetime"),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = renewSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await markLicenseRenewed(ctx.tenant.id, id, parsed.data.newValidUntil)
  if (!result.success) return errorResponse(result.error, 404)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "restaurant_license_renewed",
    properties: { licenseId: id, newValidUntil: parsed.data.newValidUntil },
  }).catch(() => {})

  return json(result.data)
}
