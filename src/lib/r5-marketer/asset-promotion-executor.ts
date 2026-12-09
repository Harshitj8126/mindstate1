// src/lib/r5-marketer/asset-promotion-executor.ts
//
// R5 Marketer — Phase 4: ASSET Promotion Executor.
//
// Called when the owner approves an ASSET promotion proposal. Creates
// the AssetPromotion row, runs moderation, debits the wallet, + tracks
// performance.

import { db } from "@/lib/db"
import { autoScanPromotion } from "../asset-promotion-moderation"
import { debitWalletForPromo } from "../asset-promotion-wallet"

// ─── 2.1 executeApprovedAssetPromotion ────────────────────────────────────────

export async function executeApprovedAssetPromotion(
  tenantId: string,
  proposalId: string,
): Promise<{ promotionId?: string; error?: string }> {
  try {
    // 1. Load the proposal
    const proposal = await db.aiActionProposal.findFirst({
      where: { id: proposalId, tenantId, roleId: "R5" },
    })
    if (!proposal) return { error: "Proposal not found" }
    if (proposal.status !== "approved" && proposal.status !== "pending") {
      return { error: `Proposal already ${proposal.status}` }
    }

    const actionData = JSON.parse(proposal.actionData || "{}")

    // 2. Get the storefront URL (default)
    let ctaUrl = actionData.ctaUrl || ""
    if (!ctaUrl) {
      const storefront = await db.assetStorefront.findFirst({
        where: { tenantId },
        select: { id: true, slug: true },
      }).catch(() => null)
      if (storefront) {
        ctaUrl = `https://asset.app/store/${storefront.slug || storefront.id}`
      } else {
        ctaUrl = `https://asset.app/store/${tenantId}`
      }
    }

    // 3. Run moderation check
    const scanResult = autoScanPromotion({
      title: actionData.title || proposal.title,
      body: actionData.body || proposal.description,
      audienceType: actionData.audienceType || "followers",
      objective: actionData.objective || "footfall",
    })

    if (!scanResult.passed) {
      // Moderation failed — mark as rejected
      await db.aiActionProposal.update({
        where: { id: proposalId },
        data: {
          status: "rejected",
          executionResultJson: JSON.stringify({ moderationFailed: true, reason: scanResult.reason }),
        },
      })
      return { error: `Moderation failed: ${scanResult.reason || "content flagged"}` }
    }

    // 4. Create the AssetPromotion row
    const promotion = await db.assetPromotion.create({
      data: {
        tenantId,
        objective: actionData.objective || "footfall",
        audienceType: actionData.audienceType || "followers",
        audienceSize: actionData.audienceSize || 0,
        title: actionData.title || proposal.title.slice(0, 50),
        body: actionData.body || proposal.description.slice(0, 150),
        ctaType: actionData.ctaType || "visit_storefront",
        ctaUrl,
        status: "approved",
        costPaise: actionData.costPaise || 0,
        reviewStatus: "auto_approved",
        sentAt: new Date(),
      },
    })

    // 5. Debit the wallet
    if (actionData.costPaise > 0) {
      try {
        await debitWalletForPromo(tenantId, actionData.costPaise, promotion.id)
      } catch (err: any) {
        console.warn("[r5-asset-exec] wallet debit failed (non-fatal):", err?.message || err)
      }
    }

    // 6. Update the proposal
    await db.aiActionProposal.update({
      where: { id: proposalId },
      data: {
        status: "executed",
        executedAt: new Date(),
        executionResultJson: JSON.stringify({
          promotionId: promotion.id,
          status: "approved",
          costPaise: actionData.costPaise,
        }),
      },
    })

    // 7. Create R5CampaignPerformance row
    await db.r5CampaignPerformance.create({
      data: {
        tenantId,
        proposalId,
        costPaise: actionData.costPaise || 0,
      },
    }).catch(() => {})

    // 8. Publish broadcast.sent event (so R6 can track)
    try {
      const { publishBroadcastSent } = await import("./event-publishing")
      await publishBroadcastSent(tenantId, promotion.id, actionData.audienceSize || 0, 0)
    } catch {}

    return { promotionId: promotion.id }
  } catch (err: any) {
    console.error("[r5-asset-exec] executeApprovedAssetPromotion failed:", err?.message || err)
    return { error: String(err?.message || err).slice(0, 200) }
  }
}
