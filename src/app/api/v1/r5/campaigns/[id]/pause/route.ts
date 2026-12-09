import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// POST /api/v1/r5/campaigns/[id]/pause — pause an active campaign
//
// Updates the CampaignSequence status from "active" to "paused" + records
// an AiActionLog row for the audit trail. The owner can resume the campaign
// from the dashboard (sets status back to "active").

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    // Verify the campaign belongs to this tenant + is active
    const campaign = await db.campaignSequence.findFirst({
      where: { tenantId: ctx.tenantId, id: params.id },
      select: { id: true, status: true, name: true },
    })
    if (!campaign) return NextResponse.json({ error: "Campaign not found" }, { status: 404 })
    if (campaign.status !== "active") {
      return NextResponse.json({ error: `Campaign is not active (status: ${campaign.status})` }, { status: 400 })
    }

    // Pause the campaign
    await db.campaignSequence.update({
      where: { id: params.id },
      data: { status: "paused" },
    })

    // Record the action in AiActionLog
    await db.aiActionLog.create({
      data: {
        tenantId: ctx.tenantId,
        roleId: "R5",
        actionType: "campaign_pause",
        behaviorMode: "responsive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({
          itemType: "campaign_pause",
          actionId: "manual_dashboard_pause",
          campaignSequenceId: params.id,
          campaignName: campaign.name,
          userId: ctx.userId,
          timestamp: new Date().toISOString(),
        }),
        result: `Campaign "${campaign.name}" paused by owner via dashboard`,
        duration: 0,
      },
    }).catch(() => {})

    return NextResponse.json({ ok: true, campaignId: params.id, status: "paused" })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
