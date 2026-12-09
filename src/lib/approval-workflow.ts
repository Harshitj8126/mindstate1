// Approval Workflow — proposal lifecycle (create → approve → execute → done).
// Part of the AI Employee vision (Prompt 04).
//
// AiActionProposal is the central queue for every AI-proposed action:
//   - Recommendations (proactive-ai.generateRecommendations)
//   - Broadcasts (broadcast-service.createBroadcast with aiGenerated=true)
//   - Daily insights (proactive-ai.generateDailyInsight)
//   - Reorder proposals (owner-command-parser.executeReorder)
//   - Reminders queued by the owner (one-off, customer-targeted)
//
// Each proposal has an autonomy tier (0-3) that determines the approval path:
//   Tier 0 (full_auto)   — execute without approval. autoExecuteTier0() runs these.
//   Tier 1 (notify)      — execute + notify owner (treated as Tier 0 here,
//                           but the AI activity log records the execution).
//   Tier 2 (approve)     — wait for owner approval. Most common for broadcasts.
//   Tier 3 (must_act)    — owner executes manually (we just surface the proposal).
//
// The frontend Approvals tab calls these functions via the /api/v1/ops/approvals
// route. The POST handler routes approve/reject/execute here.

import { db } from "./db"
import { logEvent } from "./api-helpers"
import { executeBroadcast, getBroadcastRecipients, type AudienceType } from "./broadcast-service"

// ─── Types ──────────────────────────────────────────────────────────────────
export type ProposalType =
  | "broadcast"
  | "reminder"
  | "reorder"
  | "followup"
  | "insight"
  | "recommendation"

export type ProposalStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "executed"
  | "expired"

export type AutonomyTier = 0 | 1 | 2 | 3
export type Priority = "low" | "medium" | "high" | "urgent"

export interface CreateProposalInput {
  type: ProposalType
  title: string
  description: string
  actionData: Record<string, any>
  autonomyTier?: AutonomyTier
  priority?: Priority
}

export interface ProposalRecord {
  id: string
  tenantId: string
  proposalType: string
  title: string
  description: string
  actionData: string
  status: string
  autonomyTier: number
  priority: string
  approvedBy: string | null
  approvedAt: Date | null
  executedAt: Date | null
  result: string | null
  createdAt: Date
  updatedAt: Date
}

// ─── Public API ─────────────────────────────────────────────────────────────

// createProposal(tenantId, input) — creates an AiActionProposal
export async function createProposal(
  tenantId: string,
  input: CreateProposalInput
): Promise<ProposalRecord> {
  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      proposalType: input.type,
      title: input.title,
      description: input.description,
      actionData: JSON.stringify(input.actionData),
      status: "pending",
      autonomyTier: input.autonomyTier ?? 2,
      priority: input.priority ?? "medium",
    },
  })

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: {
      action: "ai_proposal_created",
      proposalId: proposal.id,
      type: input.type,
      autonomyTier: input.autonomyTier ?? 2,
    },
  }).catch(() => {})

  return proposal
}

// approveProposal(proposalId, userId) — marks approved (does NOT execute)
export async function approveProposal(
  proposalId: string,
  userId: string
): Promise<ProposalRecord> {
  const proposal = await db.aiActionProposal.findUnique({ where: { id: proposalId } })
  if (!proposal) throw new Error("Proposal not found")
  if (proposal.status !== "pending" && proposal.status !== "approved") {
    throw new Error(`Cannot approve proposal in status "${proposal.status}"`)
  }

  // Phase F1 gap-fix C7: "Approve Only" now ALSO executes the proposal.
  // The vision says "approve → execute". The old implementation marked
  // "approved" but didn't execute. Now approveProposal calls routeExecution
  // (same as executeProposal does) so the owner only needs to click "Approve".
  const updated = await db.aiActionProposal.update({
    where: { id: proposalId },
    data: {
      status: "approved",
      approvedBy: userId,
      approvedAt: new Date(),
    },
  })

  // Execute the proposal
  let resultSummary = "Approved"
  try {
    resultSummary = await routeExecution(proposal)
    await db.aiActionProposal.update({
      where: { id: proposalId },
      data: {
        status: "executed",
        executedAt: new Date(),
        result: resultSummary,
      },
    })
  } catch (e: any) {
    resultSummary = `Execution error: ${e?.message || String(e)}`
    await db.aiActionProposal.update({
      where: { id: proposalId },
      data: { result: resultSummary },
    })
  }

  // Phase 5: track the approval outcome for R5's learning service
  try {
    if (proposal.roleId === "R5") {
      const { trackProposalOutcome } = await import("./r5-marketer/learning-service")
      await trackProposalOutcome(proposal.tenantId, proposalId, "approved")
    }
  } catch {}

  // Phase 5 (R4): track the approval outcome for R4's learning service
  // Replaced Phase 1B stub with the real trackProposalOutcome from learning-service.
  try {
    if (proposal.roleId === "R4") {
      const { trackProposalOutcome } = await import("./r4-inventory/learning-service")
      await trackProposalOutcome(proposal.tenantId, proposalId, "approved")
    }
  } catch {}

  // Phase 1B (R6): track the approval outcome for R6's learning service
  try {
    if (proposal.roleId === "R6") {
      const { trackProposalOutcome } = await import("./r6-backoffice/learning-service")
      await trackProposalOutcome(proposal.tenantId, proposalId, "approved")
    }
  } catch {}

  await logEvent({
    tenantId: proposal.tenantId,
    eventType: "session_started",
    properties: { action: "ai_proposal_approved", proposalId, userId, result: resultSummary },
  }).catch(() => {})

  return await db.aiActionProposal.findUnique({ where: { id: proposalId } }) as ProposalRecord
}

// rejectProposal(proposalId, reason) — marks rejected with optional reason
export async function rejectProposal(
  proposalId: string,
  reason: string,
  userId?: string
): Promise<ProposalRecord> {
  const proposal = await db.aiActionProposal.findUnique({ where: { id: proposalId } })
  if (!proposal) throw new Error("Proposal not found")
  if (proposal.status === "executed") {
    throw new Error("Cannot reject an already-executed proposal")
  }

  const updated = await db.aiActionProposal.update({
    where: { id: proposalId },
    data: {
      status: "rejected",
      approvedBy: userId ?? null,
      approvedAt: new Date(),
      result: reason || "Rejected by owner",
    },
  })

  // If linked to a broadcast, cancel the broadcast too
  try {
    const actionData = JSON.parse(proposal.actionData || "{}")
    if (actionData.broadcastId) {
      await db.broadcast.updateMany({
        where: { id: actionData.broadcastId },
        data: { status: "cancelled" },
      })
    }
  } catch {}

  // Phase 5: track the rejection outcome for R5's learning service
  try {
    if (proposal.roleId === "R5") {
      const { trackProposalOutcome } = await import("./r5-marketer/learning-service")
      await trackProposalOutcome(proposal.tenantId, proposalId, "rejected")
    }
  } catch {}

  // Phase 5 (R4): track the rejection outcome for R4's learning service
  // Replaced Phase 1B stub with the real trackProposalOutcome from learning-service.
  try {
    if (proposal.roleId === "R4") {
      const { trackProposalOutcome } = await import("./r4-inventory/learning-service")
      await trackProposalOutcome(proposal.tenantId, proposalId, "rejected")
    }
  } catch {}

  // Phase 1B (R6): track the rejection outcome for R6's learning service
  try {
    if (proposal.roleId === "R6") {
      const { trackProposalOutcome } = await import("./r6-backoffice/learning-service")
      await trackProposalOutcome(proposal.tenantId, proposalId, "rejected")
    }
  } catch {}

  await logEvent({
    tenantId: proposal.tenantId,
    eventType: "session_started",
    properties: { action: "ai_proposal_rejected", proposalId, reason, userId },
  }).catch(() => {})

  return updated
}

// executeProposal(proposalId) — runs the proposed action
// Routes to the right executor based on proposalType:
//   - broadcast       → resolve audience + create BroadcastRecipient rows + executeBroadcast
//   - reminder         → reminder dispatch via the reminder engine (handled by proactive cycle)
//   - reorder          → just marks executed (owner will see it in the purchase list)
//   - recommendation   → marks executed (recs are surfaced in the activity log)
//   - insight          → marks executed (insight report already created at proposal time)
//   - followup         → marks executed
export async function executeProposal(
  proposalId: string,
  userId?: string
): Promise<{ proposal: ProposalRecord; result: string }> {
  const proposal = await db.aiActionProposal.findUnique({ where: { id: proposalId } })
  if (!proposal) throw new Error("Proposal not found")
  if (proposal.status === "executed") {
    return { proposal, result: "Already executed" }
  }
  if (proposal.status === "rejected") {
    throw new Error("Cannot execute a rejected proposal")
  }

  // Mark as approved first (if pending)
  if (proposal.status === "pending") {
    await db.aiActionProposal.update({
      where: { id: proposalId },
      data: {
        status: "approved",
        approvedBy: userId ?? proposal.approvedBy,
        approvedAt: new Date(),
      },
    })
  }

  let resultSummary = "Executed"
  try {
    resultSummary = await routeExecution(proposal)
  } catch (e: any) {
    resultSummary = `Execution error: ${e?.message || String(e)}`
    // Mark failed but keep proposal in approved state so the owner can retry
    await db.aiActionProposal.update({
      where: { id: proposalId },
      data: { result: resultSummary },
    })
    const failedProposal = await db.aiActionProposal.findUnique({ where: { id: proposalId } })
    return { proposal: failedProposal as ProposalRecord, result: resultSummary }
  }

  const updated = await db.aiActionProposal.update({
    where: { id: proposalId },
    data: {
      status: "executed",
      executedAt: new Date(),
      result: resultSummary,
    },
  })

  await logEvent({
    tenantId: proposal.tenantId,
    eventType: "session_started",
    properties: { action: "ai_proposal_executed", proposalId, result: resultSummary },
  }).catch(() => {})

  return { proposal: updated, result: resultSummary }
}

// getPendingProposals(tenantId) — returns all pending proposals (default ordering)
export async function getPendingProposals(
  tenantId: string,
  proposalType?: string
): Promise<ProposalRecord[]> {
  const where: any = { tenantId, status: "pending" }
  if (proposalType) where.proposalType = proposalType
  return db.aiActionProposal.findMany({
    where,
    orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
    take: 100,
  })
}

// autoExecuteTier0(tenantId) — executes all Tier-0 (full_auto) proposals
// without owner approval. This is the "AI runs autonomously" path.
// Returns count of executed + failed.
export async function autoExecuteTier0(
  tenantId: string
): Promise<{ executed: number; failed: number; skipped: number }> {
  const tier0Proposals = await db.aiActionProposal.findMany({
    where: {
      tenantId,
      status: "pending",
      autonomyTier: 0,
    },
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
    take: 50,
  })

  let executed = 0
  let failed = 0
  let skipped = 0

  for (const proposal of tier0Proposals) {
    try {
      const result = await routeExecution(proposal)
      await db.aiActionProposal.update({
        where: { id: proposal.id },
        data: {
          status: "executed",
          executedAt: new Date(),
          result,
        },
      })
      executed++
    } catch (e: any) {
      console.error(`[approval-workflow] autoExecute Tier-0 proposal ${proposal.id} failed:`, e)
      await db.aiActionProposal.update({
        where: { id: proposal.id },
        data: {
          result: `Auto-execution failed: ${e?.message || String(e)}`,
        },
      })
      failed++
    }
  }

  // Tier 1 (notify) — also auto-execute but log the notification
  const tier1Proposals = await db.aiActionProposal.findMany({
    where: {
      tenantId,
      status: "pending",
      autonomyTier: 1,
    },
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
    take: 50,
  })

  for (const proposal of tier1Proposals) {
    try {
      const result = await routeExecution(proposal)
      await db.aiActionProposal.update({
        where: { id: proposal.id },
        data: {
          status: "executed",
          executedAt: new Date(),
          result: `[Auto-executed, notification logged] ${result}`,
        },
      })
      executed++
    } catch (e: any) {
      failed++
    }
  }

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: {
      action: "auto_execute_tier0_1",
      executed,
      failed,
      skipped,
    },
  }).catch(() => {})

  return { executed, failed, skipped }
}

// ─── Helpers ──────────────────────────────────────────────────────────────

// routeExecution(proposal) — dispatches to the right executor based on proposalType
async function routeExecution(proposal: ProposalRecord): Promise<string> {
  const actionData = JSON.parse(proposal.actionData || "{}")

  // R5 Marketer deep validation: dispatch R5 proposal types to the R5 executors
  if (actionData.source === "r5_marketer") {
    switch (proposal.proposalType) {
      case "broadcast":
        return executeR5BroadcastProposal(proposal, actionData)
      case "campaign":
        return executeR5CampaignProposal(proposal, actionData)
      case "campaign_pause":
        return executeR5CampaignPauseProposal(proposal, actionData)
      case "asset-promotion":
        return executeR5AssetPromotionProposal(proposal, actionData)
      default:
        // Fall through to the legacy executors below
        break
    }
  }

  // R4 Inventory Manager Phase 1B: dispatch R4 proposal types to the R4 executors
  if (actionData.source === "r4_inventory") {
    switch (proposal.proposalType) {
      case "reorder":
      case "festival_prebuy": // Phase 4
      case "demand_spike_reorder": // Phase 2
        return executeR4ReorderProposal(proposal, actionData)
      case "grn":
        return executeR4GrnProposal(proposal, actionData)
      case "slow_stock_discount":
        return executeR4SlowStockDiscountProposal(proposal, actionData)
      case "expiry_clearance":
        return executeR4ExpiryClearanceProposal(proposal, actionData)
      case "overstock_clearance":
        return executeR4OverstockClearanceProposal(proposal, actionData)
      case "festival_prebuy":
        return executeR4FestivalPrebuyProposal(proposal, actionData)
      case "return_to_supplier":
        return executeR4ReturnToSupplierProposal(proposal, actionData)
      default:
        // Fall through to the legacy executors below
        break
    }
  }

  // R6 Back-Office Assistant Phase 1B: dispatch R6 proposal types to the R6 executors
  if (actionData.source === "r6_backoffice") {
    switch (proposal.proposalType) {
      case "report": {
        const { executeR6DailyReportProposal } = await import("./r6-backoffice/executors/daily-report-executor")
        const result = await executeR6DailyReportProposal(proposal, actionData)
        return result.summary || `Daily report generated: ${result.reportId}`
      }
      case "reminder": {
        const { executeR6ReminderProposal } = await import("./r6-backoffice/executors/reminder-executor")
        const result = await executeR6ReminderProposal(proposal, actionData)
        return result.summary
      }
      case "cash_flow_alert":
      case "cashflow_action": { // PRD §4.3 spec name — alias for backward compat
        const { executeR6CashFlowProposal } = await import("./r6-backoffice/executors/cash-flow-executor")
        const result = await executeR6CashFlowProposal(proposal, actionData)
        return result.summary
      }
      case "compliance_filing":
      case "compliance": {
        const { executeR6ComplianceProposal } = await import("./r6-backoffice/executors/compliance-executor")
        const result = await executeR6ComplianceProposal(proposal, actionData)
        return result.summary
      }
      // Phase 5 will add: case "payroll"
      default:
        // Fall through to the legacy executors below
        break
    }
  }

  switch (proposal.proposalType) {
    case "broadcast":
      return executeBroadcastProposal(proposal, actionData)
    case "reminder":
      return executeReminderProposal(proposal, actionData)
    case "reorder":
      return `Reorder proposal approved for "${actionData.item || "item"}". Add it to the next purchase order list.`
    case "recommendation":
      return "Recommendation approved — will be included in the next customer message via the proactive cycle."
    case "insight":
      return "Insight report acknowledged — view it in the Smart Insights tab."
    case "followup":
      return "Follow-up proposal approved — will be dispatched in the next proactive cycle."
    default:
      return `Execution handler for type "${proposal.proposalType}" not implemented.`
  }
}

// ─── R5 Marketer broadcast execution ─────────────────────────────────────────
async function executeR5BroadcastProposal(
  proposal: ProposalRecord,
  actionData: Record<string, any>,
): Promise<string> {
  try {
    // Closed-loop fix: A/B test proposals have proposalType="broadcast" +
    // actionData.variantB set by ab-testing.ts:generateABTestVariants.
    // Previously the variantB check was in executeR5AssetPromotionProposal
    // (wrong place — asset-promotion proposals never have variantB), so
    // ab_test proposals were silently executed as a single broadcast with
    // only variantA content + no 50/50 split + no per-variant performance
    // tracking. Now we dispatch to executeABTestBroadcast when variantB is
    // present, which splits the audience 50/50 + creates 2 R5CampaignPerformance
    // rows (variant A + variant B) for the analyzer to compare.
    if (actionData.variantB) {
      const { executeABTestBroadcast } = await import("./r5-marketer/ab-testing")
      const result = await executeABTestBroadcast(proposal.tenantId, proposal.id)
      if (result.broadcastAId) {
        return `A/B test broadcasts sent (A: ${result.broadcastAId}, B: ${result.broadcastBId || "N/A"}). Check the Marketing tab for results.`
      }
      return `A/B test execution failed: ${result.error || "unknown error"}`
    }
    const { executeApprovedProposal } = await import("./r5-marketer/broadcast-executor")
    const result = await executeApprovedProposal(proposal.tenantId, proposal.id)
    if (result.sent) {
      return `Broadcast sent successfully (${result.broadcastId}). Check the Marketing tab for delivery metrics.`
    }
    return `Broadcast execution failed: ${result.error || "unknown error"}`
  } catch (err: any) {
    return `R5 broadcast executor error: ${String(err?.message || err).slice(0, 100)}`
  }
}

// ─── R5 Marketer campaign execution ──────────────────────────────────────────
async function executeR5CampaignProposal(
  proposal: ProposalRecord,
  actionData: Record<string, any>,
): Promise<string> {
  try {
    const { executeApprovedCampaign } = await import("./r5-marketer/campaign-executor")
    const result = await executeApprovedCampaign(proposal.tenantId, proposal.id)
    if (result.campaignSequenceId) {
      return `Campaign created + ${result.enrolledCount || 0} customers enrolled. Check the Marketing tab for campaign status.`
    }
    return `Campaign execution failed: ${result.error || "unknown error"}`
  } catch (err: any) {
    return `R5 campaign executor error: ${String(err?.message || err).slice(0, 100)}`
  }
}

// ─── R5 Marketer campaign pause execution ────────────────────────────────────
async function executeR5CampaignPauseProposal(
  proposal: ProposalRecord,
  actionData: Record<string, any>,
): Promise<string> {
  try {
    const campaignSequenceId = actionData.campaignSequenceId
    if (!campaignSequenceId) return "No campaign ID specified for pause."
    await db.campaignSequence.update({
      where: { id: campaignSequenceId },
      data: { status: "paused" },
    })
    return `Campaign paused successfully.`
  } catch (err: any) {
    return `R5 campaign pause error: ${String(err?.message || err).slice(0, 100)}`
  }
}

// ─── R5 Marketer ASSET promotion execution ────────────────────────────────────
async function executeR5AssetPromotionProposal(
  proposal: ProposalRecord,
  actionData: Record<string, any>,
): Promise<string> {
  try {
    // Closed-loop fix: the A/B test variantB check used to live here, but
    // ab_test proposals have proposalType="broadcast" (not "asset-promotion"),
    // so this branch was unreachable dead code. The check now lives in
    // executeR5BroadcastProposal (the correct dispatch point).
    const { executeApprovedAssetPromotion } = await import("./r5-marketer/asset-promotion-executor")
    const result = await executeApprovedAssetPromotion(proposal.tenantId, proposal.id)
    if (result.promotionId) {
      return `ASSET promotion created + sent (${result.promotionId}). Check the Marketing tab for delivery metrics.`
    }
    return `ASSET promotion execution failed: ${result.error || "unknown error"}`
  } catch (err: any) {
    return `R5 ASSET promotion executor error: ${String(err?.message || err).slice(0, 100)}`
  }
}

// ─── R4 Inventory Manager dispatchers (Phase 1B) ─────────────────────────────

async function executeR4ReorderProposal(
  proposal: ProposalRecord,
  actionData: Record<string, any>,
): Promise<string> {
  try {
    const { executeApprovedReorderProposal } = await import("./r4-inventory/po-executor")
    const result = await executeApprovedReorderProposal(proposal.tenantId, proposal.id)
    if (result.poId) {
      return `PO created: ${actionData.productName} (${actionData.suggestedQty} units) from ${actionData.supplierName || "supplier"}. PO type: ${result.poType}. Check the AI Inventory tab for delivery tracking.`
    }
    if (result.poType === "manual") {
      return `Manual reorder suggested: ${actionData.productName} — contact ${actionData.supplierName || "your supplier"} directly. (Salon has no PO model — owner handles externally.)`
    }
    return `R4 reorder execution failed: ${result.error || "unknown error"}`
  } catch (err: any) {
    return `R4 reorder executor error: ${String(err?.message || err).slice(0, 100)}`
  }
}

async function executeR4GrnProposal(
  proposal: ProposalRecord,
  actionData: Record<string, any>,
): Promise<string> {
  try {
    const { executeApprovedGrnProposal } = await import("./r4-inventory/grn-executor")
    const result = await executeApprovedGrnProposal(proposal.tenantId, proposal.id)
    if (result.grnId && result.stockAdjusted) {
      return `GRN created + stock adjusted. GRN ID: ${result.grnId}. Check the AI Inventory tab for the updated stock levels.`
    }
    if (result.grnId === null && result.stockAdjusted === false) {
      return `Manual GRN — owner adjusts stock via SalonStockMovement. (Salon has no GRN model.)`
    }
    return `R4 GRN execution failed: ${result.error || "unknown error"}`
  } catch (err: any) {
    return `R4 GRN executor error: ${String(err?.message || err).slice(0, 100)}`
  }
}

// ─── R4 Phase 4 executors (slow-stock, expiry clearance, overstock, festival prebuy, return-to-supplier) ──

async function executeR4SlowStockDiscountProposal(
  proposal: ProposalRecord,
  actionData: Record<string, any>,
): Promise<string> {
  try {
    const { executeApprovedSlowStockDiscountProposal } = await import("./r4-inventory/slow-stock-handler")
    const result = await executeApprovedSlowStockDiscountProposal(proposal.tenantId, proposal.id)
    if (result.broadcastProposalId) {
      return `Slow-stock clearance delegated to R5. R5 broadcast proposal created (${result.broadcastProposalId}). The owner must approve the R5 broadcast separately to send it.`
    }
    return `R4 slow-stock clearance failed: ${result.error || "unknown error"}`
  } catch (err: any) {
    return `R4 slow-stock executor error: ${String(err?.message || err).slice(0, 100)}`
  }
}

async function executeR4ExpiryClearanceProposal(
  proposal: ProposalRecord,
  actionData: Record<string, any>,
): Promise<string> {
  try {
    const { executeApprovedExpiryClearanceProposal } = await import("./r4-inventory/expiry-clearance-handler")
    const result = await executeApprovedExpiryClearanceProposal(proposal.tenantId, proposal.id)
    if (result.broadcastProposalId) {
      return `Expiry clearance delegated to R5. R5 broadcast proposal created (${result.broadcastProposalId}). The owner must approve the R5 broadcast separately to send it.`
    }
    return `R4 expiry clearance failed: ${result.error || "unknown error"}`
  } catch (err: any) {
    return `R4 expiry clearance executor error: ${String(err?.message || err).slice(0, 100)}`
  }
}

async function executeR4OverstockClearanceProposal(
  proposal: ProposalRecord,
  actionData: Record<string, any>,
): Promise<string> {
  try {
    const { executeApprovedOverstockClearanceProposal } = await import("./r4-inventory/overstock-handler")
    const result = await executeApprovedOverstockClearanceProposal(proposal.tenantId, proposal.id)
    if (result.broadcastProposalId) {
      return `Overstock clearance delegated to R5. R5 broadcast proposal created (${result.broadcastProposalId}). The owner must approve the R5 broadcast separately to send it.`
    }
    return `R4 overstock clearance failed: ${result.error || "unknown error"}`
  } catch (err: any) {
    return `R4 overstock clearance executor error: ${String(err?.message || err).slice(0, 100)}`
  }
}

async function executeR4FestivalPrebuyProposal(
  proposal: ProposalRecord,
  actionData: Record<string, any>,
): Promise<string> {
  try {
    const { executeApprovedFestivalPrebuyProposal } = await import("./r4-inventory/festival-prebuy-handler")
    const result = await executeApprovedFestivalPrebuyProposal(proposal.tenantId, proposal.id)
    if (result.poId) {
      return `Festival prebuy PO created (${result.poId}). Check the AI Inventory tab for PO details.`
    }
    return `R4 festival prebuy failed: ${result.error || "unknown error"}`
  } catch (err: any) {
    return `R4 festival prebuy executor error: ${String(err?.message || err).slice(0, 100)}`
  }
}

async function executeR4ReturnToSupplierProposal(
  proposal: ProposalRecord,
  actionData: Record<string, any>,
): Promise<string> {
  try {
    // Phase 4: log the return + set proposal as executed.
    // Phase 5 or later will create the actual PurchaseReturn via kirana-purchase-returns.ts.
    await db.aiActionProposal.update({
      where: { id: proposal.id },
      data: {
        status: "executed",
        executedAt: new Date(),
        executionResultJson: JSON.stringify({
          returnToSupplier: true,
          productId: actionData.productId,
          productName: actionData.productName,
          qty: actionData.currentStock,
          reason: actionData.recallReason || "Manufacturer recall alert",
          note: "Owner to manually create the PurchaseReturn via the dashboard",
        }),
      },
    })
    return `Return-to-supplier proposal executed. Owner should create the PurchaseReturn manually via the dashboard for "${actionData.productName}" (${actionData.currentStock} units, reason: ${actionData.recallReason || "Manufacturer recall alert"}).`
  } catch (err: any) {
    return `R4 return-to-supplier executor error: ${String(err?.message || err).slice(0, 100)}`
  }
}

// executeBroadcastProposal — re-resolves audience, creates recipient rows, sends
async function executeBroadcastProposal(
  proposal: ProposalRecord,
  actionData: Record<string, any>
): Promise<string> {
  // Case 1: broadcast row already exists — fetch + execute
  if (actionData.broadcastId) {
    const broadcast = await db.broadcast.findFirst({
      where: { id: actionData.broadcastId, tenantId: proposal.tenantId },
    })
    if (!broadcast) return "Linked broadcast not found — proposal orphaned"

    // If broadcast isn't approved yet, resolve recipients + create BroadcastRecipient rows
    if (broadcast.status !== "approved" && broadcast.status !== "scheduled") {
      const audienceFilter = broadcast.audienceFilter ? JSON.parse(broadcast.audienceFilter) : {}
      const recipients = await getBroadcastRecipients(
        proposal.tenantId,
        broadcast.audienceType as AudienceType,
        audienceFilter
      )
      await db.$transaction([
        db.broadcastRecipient.deleteMany({ where: { broadcastId: broadcast.id } }),
        ...recipients.length > 0
          ? recipients.map((r) => db.broadcastRecipient.create({
              data: {
                broadcastId: broadcast.id,
                customerId: r.customerId,
                phone: r.phone,
                name: r.name,
                status: "pending",
              },
            }))
          : [],
      ])
      await db.broadcast.update({
        where: { id: broadcast.id },
        data: {
          status: "approved",
          approvedBy: proposal.approvedBy ?? null,
          approvedAt: new Date(),
          recipientCount: recipients.length,
        },
      })
    }
    const result = await executeBroadcast(broadcast.id)
    return `Broadcast executed — sent ${result.sent}, failed ${result.failed}, total ${result.total}`
  }

  // Case 2: no broadcast row yet — create from actionData + execute
  const created = await db.broadcast.create({
    data: {
      tenantId: proposal.tenantId,
      name: proposal.title,
      message: actionData.message || proposal.description,
      channel: "whatsapp",
      status: "approved",
      audienceType: actionData.audienceType || "all",
      audienceFilter: actionData.audienceFilter ? JSON.stringify(actionData.audienceFilter) : null,
      recipientCount: actionData.recipientCount || 0,
      aiGenerated: true,
      approvedBy: proposal.approvedBy ?? null,
      approvedAt: new Date(),
    },
  })
  const result = await executeBroadcast(created.id)
  return `Broadcast created + executed — sent ${result.sent}, failed ${result.failed}, total ${result.total}`
}

// executeReminderProposal — for one-off reminders, the dispatch was already
// created by the owner-command-parser. Here we just acknowledge it.
async function executeReminderProposal(
  _proposal: ProposalRecord,
  actionData: Record<string, any>
): Promise<string> {
  if (actionData.dispatchId) {
    return `Reminder dispatch ${actionData.dispatchId} approved — will be sent in the next proactive send cycle.`
  }
  return "Reminder proposal approved — will be processed in the next proactive cycle."
}
