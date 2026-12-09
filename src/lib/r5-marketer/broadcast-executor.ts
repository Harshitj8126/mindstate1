// src/lib/r5-marketer/broadcast-executor.ts
//
// R5 Marketer — Phase 1B: Broadcast Execution Flow.
//
// When the owner approves a broadcast proposal, this module:
//   1. Loads the AiActionProposal
//   2. Generates the broadcast content (if not pre-generated)
//   3. Creates the Broadcast via broadcast-service.ts
//   4. Executes the broadcast (sends via WhatsApp)
//   5. Updates the proposal status to "executed"
//   6. Creates an R5CampaignPerformance row for tracking

import { db } from "@/lib/db"
import { createBroadcast, executeBroadcast } from "../broadcast-service"
import { generateBroadcastContent } from "./broadcast-generator"

// ─── 3.1 executeApprovedProposal ─────────────────────────────────────────────

export async function executeApprovedProposal(
  tenantId: string,
  proposalId: string,
): Promise<{ sent: boolean; broadcastId?: string; error?: string }> {
  try {
    // 1. Load the proposal
    const proposal = await db.aiActionProposal.findFirst({
      where: { id: proposalId, tenantId, roleId: "R5" },
    })
    if (!proposal) return { sent: false, error: "Proposal not found" }
    if (proposal.status !== "approved" && proposal.status !== "pending") {
      return { sent: false, error: `Proposal already ${proposal.status}` }
    }

    // Parse actionData
    const actionData = JSON.parse(proposal.actionData || "{}")

    // 2. Load the tenant
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true, businessType: true },
    })
    if (!tenant) return { sent: false, error: "Tenant not found" }

    // 3. Determine the language
    let language = "en"
    try {
      const { getBriefingLanguage } = await import("../r7-assistant/multilingual")
      language = await getBriefingLanguage(tenantId)
    } catch {}

    // 4. Generate the broadcast content (if not pre-generated)
    let content = actionData.content || ""
    if (!content) {
      // Reconstruct the opportunity for content generation
      const opp = {
        type: actionData.opportunityType || "festival",
        severity: proposal.priority === "high" ? "high" : "medium",
        title: proposal.title,
        description: proposal.description,
        actionType: "broadcast",
        actionData,
        estimatedReach: proposal.estimatedReach || 100,
        estimatedRevenue: (proposal.estimatedValuePaise || 0) / 100,
        estimatedCost: (proposal.estimatedCostPaise || 0) / 100,
      }
      const generated = await generateBroadcastContent(tenantId, opp as any, tenant.name, language)
      content = generated.content
    }

    // 5. Determine the audience
    const audienceType = actionData.audienceType || "all"
    const audienceFilter: Record<string, any> = {}
    if (actionData.audienceFilter?.segment) {
      audienceFilter.segmentName = actionData.audienceFilter.segment
    } else if (actionData.audienceFilter?.segmentName) {
      audienceFilter.segmentName = actionData.audienceFilter.segmentName
    }

    // 6. Create the broadcast
    const broadcast = await createBroadcast(tenantId, {
      name: proposal.title,
      message: content,
      channel: "whatsapp",
      audienceType: audienceType as any,
      audienceFilter: Object.keys(audienceFilter).length > 0 ? audienceFilter : undefined,
      aiGenerated: true,
    })

    // 7. Execute the broadcast (send via WhatsApp)
    const result = await executeBroadcast(broadcast.id)

    // 8. Update the proposal
    await db.aiActionProposal.update({
      where: { id: proposalId },
      data: {
        status: "executed",
        executedAt: new Date(),
        executionResultJson: JSON.stringify({
          broadcastId: broadcast.id,
          sent: result.sent,
          failed: result.failed,
          total: result.total,
        }),
      },
    })

    // 9. Create R5CampaignPerformance row
    await db.r5CampaignPerformance.create({
      data: {
        tenantId,
        broadcastId: broadcast.id,
        proposalId,
        sentCount: result.sent,
        failedCount: result.failed,
        costPaise: Math.round(result.sent * 0.42 * 100), // ₹0.42 per message
      },
    })

    // 10. Update R5MarketingPreferences.lastBroadcastAt
    await db.r5MarketingPreferences.upsert({
      where: { tenantId },
      create: { tenantId, lastBroadcastAt: new Date() },
      update: { lastBroadcastAt: new Date() },
    }).catch(() => {})

    // 11. Phase 3: Publish broadcast.sent event (→ R6 tracks in marketing report)
    try {
      const { publishBroadcastSent } = await import("./event-publishing")
      await publishBroadcastSent(tenantId, broadcast.id, result.total, result.sent)
    } catch {}

    return { sent: true, broadcastId: broadcast.id }
  } catch (err: any) {
    console.error("[r5-broadcast-exec] executeApprovedProposal failed:", err?.message || err)
    return { sent: false, error: String(err?.message || err).slice(0, 200) }
  }
}

// ─── 3.2 Integration with the approval flow ──────────────────────────────────
//
// The existing approveActionProposal function (from ai-employee-proactive-service.ts)
// handles the approval. On approval, it checks the proposalType:
//   "broadcast" → calls executeApprovedProposal from broadcast-executor.ts
//   "campaign" → calls the campaign executor (Phase 2)
//   "asset-promotion" → calls the ASSET promotion executor (Phase 4)
//
// Phase 1B wires the "broadcast" type by having the approve route (or the
// proactive service) call executeApprovedProposal for R5 broadcast proposals.
