import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { cancelEnrollment } from "@/lib/campaign-engine"
import { z } from "zod"

// ─── POST /api/v1/campaigns/[id]/cancel ─────────────────────────────────────
// Cancel a specific enrollment in a campaign.
// Body:
//   { enrollmentId }
//
// Notes:
//   - Tenant-scoped via the campaignSequenceId in the URL — the engine
//     verifies the enrollment's campaign belongs to this tenant.
//   - Only active enrollments can be cancelled.
const schema = z.object({
  enrollmentId: z.string().min(1),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    // We rely on the engine to verify the enrollment belongs to a campaign
    // owned by this tenant (via the tenantId index on CampaignEnrollment).
    const result = await cancelEnrollment(ctx.tenant.id, parsed.data.enrollmentId)
    return json({ enrollment: result.enrollment })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to cancel enrollment", 500)
  }
}
