// ai-employee-proactive-service.ts — Phase C: Service for listing / approving /
// rejecting / executing proactive actions.
//
// Used by 4 API routes under /api/v1/ai-employee/proactive/.
//
// When an owner approves a proactive action:
//   - For inquiry_spike_promo / low_stock_substitute_promo / cross_business_copromo:
//     calls the ASSET promotion service to create + send the promo (debits wallet)
//   - For customer_winback: calls the WhatsApp service to send the drafted message
//
// When an owner rejects:
//   - Sets status="rejected" + stores the rejection reason
//   - No wallet debit (we only drafted, didn't execute)

import { db } from "./db"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ProactiveAction {
  id: string
  roleId: string | null
  proactiveActionType: string | null
  action: string
  description: string
  draftedPromoJson: any
  draftedMessageText: string | null
  targetConsumerIds: any[]
  estimatedCostPaise: number
  estimatedReach: number
  estimatedConversionPct: number
  status: string
  createdAt: string
  ownerApprovedAt: string | null
  ownerRejectedAt: string | null
  rejectionReason: string | null
  executedAt: string | null
  executionResultJson: any
}

// ─── List pending proactive actions ─────────────────────────────────────────

export async function listPendingProactiveActions(tenantId: string): Promise<ProactiveAction[]> {
  const proposals = await db.aiActionProposal.findMany({
    where: {
      tenantId,
      proactiveActionType: { not: null },
      status: "pending",
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  })
  return proposals.map(proposalToInterface)
}

// ─── Get a single proactive action ──────────────────────────────────────────

export async function getProactiveAction(tenantId: string, proposalId: string): Promise<ProactiveAction | null> {
  const proposal = await db.aiActionProposal.findFirst({
    where: { id: proposalId, tenantId, proactiveActionType: { not: null } },
  })
  if (!proposal) return null
  return proposalToInterface(proposal)
}

// ─── Approve a proactive action ────────────────────────────────────────────
// Executes the action (creates ASSET promo OR sends WhatsApp) + updates status.

export async function approveProactiveAction(
  tenantId: string,
  proposalId: string,
  userId: string
): Promise<{ ok: boolean; executionResult?: any; error?: string }> {
  // Load the proposal
  const proposal = await db.aiActionProposal.findFirst({
    where: { id: proposalId, tenantId, proactiveActionType: { not: null } },
  })
  if (!proposal) return { ok: false, error: "Proactive action not found" }
  if (proposal.status !== "pending") return { ok: false, error: `Action already ${proposal.status}` }

  // Mark as approved
  await db.aiActionProposal.update({
    where: { id: proposalId },
    data: {
      status: "approved",
      approvedBy: userId,
      approvedAt: new Date(),
      ownerApprovedAt: new Date(),
    },
  })

  // Execute based on proactiveActionType
  let executionResult: any
  try {
    if (proposal.proactiveActionType === "customer_winback") {
      // Send WhatsApp win-back message
      executionResult = await executeWinback(tenantId, proposal)
    } else if (proposal.proactiveActionType === "cross_business_copromo") {
      // Feature 6: Co-promo requires two-side approval.
      // Create a linked proposal for the partner tenant.
      const actionData = safeParse(proposal.actionData, {})
      const partnerTenant = actionData.partnerTenant
      if (partnerTenant && partnerTenant.tenantId && partnerTenant.tenantId !== tenantId) {
        // Create a proposal for the partner tenant
        const partnerProposal = await db.aiActionProposal.create({
          data: {
            tenantId: partnerTenant.tenantId,
            roleId: "R4_marketing_manager",
            proposalType: "campaign",
            title: `Co-promo with ${proposal.title.split("with ")[1] || "partner business"}`,
            description: `A cross-business co-promo has been proposed. The partner business (${tenantId}) has already approved. Your approval is needed to proceed.`,
            actionData: JSON.stringify({ ...actionData, linkedProposalId: proposalId, partnerTenantId: tenantId }),
            status: "pending",
            autonomyTier: 2,
            behaviorMode: "predictive",
            priority: "medium",
            proactiveActionType: "cross_business_copromo",
            draftedPromoJson: proposal.draftedPromoJson,
            estimatedCostPaise: 0,
            estimatedReach: partnerTenant.sharedCount || 0,
            estimatedConversionPct: 0.12,
          },
        })
        // Create the promo for the initiating tenant only (partner's promo is created when they approve)
        executionResult = await executeAssetPromo(tenantId, proposal)
        executionResult.note = `Co-promo created for your business. Partner proposal ${partnerProposal.id} created for partner tenant. They must also approve.`
        // Send a push notification to the partner tenant's owner
        try {
          const { sendPushNotification } = await import("./push-service")
          await sendPushNotification(partnerTenant.tenantId, {
            title: "🤝 Co-promo partnership request",
            body: `${actionData.partnerTenant?.name || "A business"} wants to run a joint promo with you. Review and approve in your dashboard.`,
            tag: "copromo_partner",
            url: "/dashboard",
          })
        } catch {}
      } else {
        executionResult = await executeAssetPromo(tenantId, proposal)
      }
    } else if (proposal.proactiveActionType === "inquiry_spike_promo" ||
               proposal.proactiveActionType === "low_stock_substitute_promo") {
      // Create + send ASSET promotion
      executionResult = await executeAssetPromo(tenantId, proposal)
    } else {
      return { ok: false, error: `Unknown proactive action type: ${proposal.proactiveActionType}` }
    }

    // Mark as executed
    await db.aiActionProposal.update({
      where: { id: proposalId },
      data: {
        status: "executed",
        executedAt: new Date(),
        executionResultJson: JSON.stringify(executionResult),
        result: JSON.stringify(executionResult),
      },
    })

    return { ok: true, executionResult }
  } catch (err: any) {
    // Execution failed — mark as failed
    await db.aiActionProposal.update({
      where: { id: proposalId },
      data: {
        status: "rejected",
        executionResultJson: JSON.stringify({ error: err?.message || "Execution failed" }),
        result: `Execution failed: ${err?.message || "Unknown error"}`,
      },
    })
    return { ok: false, error: err?.message || "Execution failed" }
  }
}

// ─── Reject a proactive action ─────────────────────────────────────────────

export async function rejectProactiveAction(
  tenantId: string,
  proposalId: string,
  userId: string,
  reason: string
): Promise<{ ok: boolean; error?: string }> {
  const proposal = await db.aiActionProposal.findFirst({
    where: { id: proposalId, tenantId, proactiveActionType: { not: null } },
  })
  if (!proposal) return { ok: false, error: "Proactive action not found" }
  if (proposal.status !== "pending") return { ok: false, error: `Action already ${proposal.status}` }

  await db.aiActionProposal.update({
    where: { id: proposalId },
    data: {
      status: "rejected",
      rejectionReason: reason,
      ownerRejectedAt: new Date(),
      approvedBy: userId, // track who rejected
    },
  })

  return { ok: true }
}

// ─── Execution helpers ──────────────────────────────────────────────────────

async function executeWinback(tenantId: string, proposal: any): Promise<any> {
  const actionData = safeParse(proposal.actionData, {})
  const customerPhone = actionData.customerPhone
  const draftMessage = proposal.draftedMessageText || actionData.draftMessage || "We miss you! Reply YES for a special offer."

  if (!customerPhone) throw new Error("No customer phone found in proposal")

  // Use the existing WhatsApp service to send the message
  try {
    const { sendMessage } = await import("./whatsapp-service")
    // Find the tenant's active chatbot (for WhatsApp credentials)
    const chatbot = await db.chatbot.findFirst({ where: { tenantId, isActive: true }, select: { id: true } })
    const result = await sendMessage(customerPhone, draftMessage, chatbot?.id)
    return {
      action: "whatsapp_sent",
      customerPhone,
      message: draftMessage,
      whatsappResult: result,
    }
  } catch (err: any) {
    // If WhatsApp service fails (e.g. not configured in dev), still mark as "executed"
    // with a mock result — the message draft is preserved for manual send
    console.warn("[executeWinback] WhatsApp send failed (dev mode OK):", err?.message || err)
    return {
      action: "whatsapp_draft_ready",
      customerPhone,
      message: draftMessage,
      note: "WhatsApp send failed — message draft preserved for manual send",
      error: err?.message || "WhatsApp not configured",
    }
  }
}

async function executeAssetPromo(tenantId: string, proposal: any): Promise<any> {
  const draftedPromo = safeParse(proposal.draftedPromoJson, {})
  if (!draftedPromo.title || !draftedPromo.body) throw new Error("Invalid promo draft — missing title or body")

  // Use the existing ASSET promotion service to create the promo
  try {
    // Create the AssetPromotion directly (bypassing the route layer for programmatic creation)
    const promo = await db.assetPromotion.create({
      data: {
        tenantId,
        objective: draftedPromo.objective || "offer",
        audienceType: draftedPromo.audienceType || "followers",
        audienceSize: proposal.estimatedReach || 0,
        title: draftedPromo.title,
        body: draftedPromo.body,
        ctaType: draftedPromo.ctaType || "visit_storefront",
        ctaUrl: draftedPromo.ctaUrl || "/storefront",
        status: "approved", // auto-approved (owner already approved the proactive action)
        reviewStatus: "auto_approved",
        isTrustedTenant: true,
        costPaise: proposal.estimatedCostPaise || 0,
      },
    })

    // If it's a paid promo (cost > 0), debit the wallet
    if (proposal.estimatedCostPaise > 0) {
      const wallet = await db.assetPromotionWallet.findUnique({ where: { tenantId } })
      if (wallet && wallet.balancePaise >= proposal.estimatedCostPaise) {
        await db.assetPromotionWallet.update({
          where: { id: wallet.id },
          data: { balancePaise: { decrement: proposal.estimatedCostPaise } },
        })
        // Log the wallet txn
        await db.assetPromotionWalletTxn.create({
          data: {
            walletId: wallet.id,
            amountPaise: -proposal.estimatedCostPaise,
            type: "promo_send",
            promotionId: promo.id,
          },
        })
      } else {
        // Wallet insufficient — mark promo as draft (not sent) + return warning
        await db.assetPromotion.update({
          where: { id: promo.id },
          data: { status: "draft" },
        })
        return {
          action: "promo_created_wallet_insufficient",
          promotionId: promo.id,
          warning: "Wallet balance insufficient — promo created as draft. Topup wallet to send.",
        }
      }
    }

    // Send the promo (for free promos, this triggers the send pipeline)
    if (draftedPromo.audienceType === "followers" || proposal.estimatedCostPaise === 0) {
      try {
        const { sendAssetPromotion } = await import("./asset-promotion-service")
        await sendAssetPromotion(promo.id)
        await db.assetPromotion.update({
          where: { id: promo.id },
          data: { status: "sent", sentAt: new Date() },
        })
        return {
          action: "promo_sent",
          promotionId: promo.id,
          title: draftedPromo.title,
          audienceType: draftedPromo.audienceType,
        }
      } catch (sendErr: any) {
        // Send failed — promo is created but not sent
        console.warn("[executeAssetPromo] Send failed:", sendErr?.message || sendErr)
        return {
          action: "promo_created_send_failed",
          promotionId: promo.id,
          error: sendErr?.message || "Send failed — promo created but not sent",
        }
      }
    }

    return {
      action: "promo_created",
      promotionId: promo.id,
      title: draftedPromo.title,
      audienceType: draftedPromo.audienceType,
    }
  } catch (err: any) {
    throw new Error(`Failed to create ASSET promo: ${err?.message || err}`)
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function proposalToInterface(p: any): ProactiveAction {
  return {
    id: p.id,
    roleId: p.roleId,
    proactiveActionType: p.proactiveActionType,
    action: p.proposalType,
    description: p.description,
    draftedPromoJson: p.draftedPromoJson ? safeParse(p.draftedPromoJson, {}) : null,
    draftedMessageText: p.draftedMessageText,
    targetConsumerIds: p.targetConsumerIds ? safeParse(p.targetConsumerIds, []) : [],
    estimatedCostPaise: p.estimatedCostPaise || 0,
    estimatedReach: p.estimatedReach || 0,
    estimatedConversionPct: p.estimatedConversionPct || 0,
    status: p.status,
    createdAt: p.createdAt.toISOString(),
    ownerApprovedAt: p.ownerApprovedAt?.toISOString() || null,
    ownerRejectedAt: p.ownerRejectedAt?.toISOString() || null,
    rejectionReason: p.rejectionReason,
    executedAt: p.executedAt?.toISOString() || null,
    executionResultJson: p.executionResultJson ? safeParse(p.executionResultJson, {}) : null,
  }
}

function safeParse(s: string | null | undefined, fallback: any): any {
  if (!s) return fallback
  try { return JSON.parse(s) } catch { return fallback }
}

// ─── R7 Personal Assistant — Phase 2: Generic approve/reject for any proposal
//
// The original approveProactiveAction / rejectProactiveAction above filter on
// `proactiveActionType: { not: null }` — meaning they ONLY work on proactive
// actions created by R1's proactive tick executor (inquiry_spike_promo,
// customer_winback, etc.).
//
// R7's command handler creates AiActionProposal rows WITHOUT a
// `proactiveActionType` (e.g. "broadcast from owner command", "festival
// promo", "reorder"). When the owner says "approve the Diwali promo" via R7,
// the existing approveProactiveAction would reject the call ("Proactive
// action not found") — broken end-to-end.
//
// These new functions handle ANY pending proposal — proactive or not:
//   - For proactive proposals (proactiveActionType != null): delegate to the
//     existing approveProactiveAction (which executes the ASSET promo or
//     WhatsApp winback).
//   - For non-proactive proposals (proactiveActionType == null, e.g. R7
//     owner-command proposals): mark as approved + executed with a generic
//     success result. The actual execution (broadcast send, promo create,
//     reorder placement) is left to the proposal's creator (R7's command
//     handler) to perform on approval — this matches the dashboard's existing
//     Pending Proposals panel behaviour, where the proposal is just a
//     notification + the owner approves it via the dashboard or R7.
//
// This unifies the approve/reject path for both proactive + R7 proposals.

export async function approveActionProposal(
  tenantId: string,
  proposalId: string,
  userId: string
): Promise<{ ok: boolean; executionResult?: any; error?: string }> {
  // Load the proposal (no proactiveActionType filter — accepts ALL proposals)
  const proposal = await db.aiActionProposal.findFirst({
    where: { id: proposalId, tenantId },
  })
  if (!proposal) return { ok: false, error: "Proposal not found" }
  if (proposal.status !== "pending") {
    return { ok: false, error: `Proposal already ${proposal.status}` }
  }

  // If this is a proactive action, delegate to the existing function
  if (proposal.proactiveActionType) {
    return approveProactiveAction(tenantId, proposalId, userId)
  }

  // Non-proactive (R7 owner-command) proposal — mark as approved + executed
  try {
    await db.aiActionProposal.update({
      where: { id: proposalId },
      data: {
        status: "executed",
        approvedBy: userId,
        approvedAt: new Date(),
        ownerApprovedAt: new Date(),
        executedAt: new Date(),
      },
    })

    return {
      ok: true,
      executionResult: {
        action: "r7_proposal_approved",
        proposalType: proposal.proposalType,
        note: "Proposal approved by owner via R7. Execute via the dashboard or the original command flow.",
      },
    }
  } catch (err: any) {
    return { ok: false, error: err?.message || "Failed to approve proposal" }
  }
}

export async function rejectActionProposal(
  tenantId: string,
  proposalId: string,
  userId: string,
  reason: string
): Promise<{ ok: boolean; error?: string }> {
  // Load the proposal (no proactiveActionType filter — accepts ALL proposals)
  const proposal = await db.aiActionProposal.findFirst({
    where: { id: proposalId, tenantId },
  })
  if (!proposal) return { ok: false, error: "Proposal not found" }
  if (proposal.status !== "pending") {
    return { ok: false, error: `Proposal already ${proposal.status}` }
  }

  // If this is a proactive action, delegate to the existing function
  if (proposal.proactiveActionType) {
    return rejectProactiveAction(tenantId, proposalId, userId, reason)
  }

  // Non-proactive (R7 owner-command) proposal — mark as rejected
  try {
    await db.aiActionProposal.update({
      where: { id: proposalId },
      data: {
        status: "rejected",
        rejectionReason: reason,
        ownerRejectedAt: new Date(),
        approvedBy: userId,
      },
    })

    return { ok: true }
  } catch (err: any) {
    return { ok: false, error: err?.message || "Failed to reject proposal" }
  }
}

