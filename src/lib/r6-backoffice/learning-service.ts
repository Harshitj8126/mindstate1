// src/lib/r6-backoffice/learning-service.ts
//
// R6 Back-Office Assistant — Phase 1B: Learning Service (STUB).
//
// Phase 1B: only writes the AiActionLog row for trackProposalOutcome.
// Phase 5 will add the full implementation:
//   - computeR6Preferences (30-day AiActionLog analysis, suppress types with <10%
//     approval over 5+ occurrences, upsert R6BackOfficePreferences.approvedReportTypes
//     + ignoredAnomalyTypes)
//   - shouldSuppressOpportunity (called by the daily-tick cron after detection)
//
// Mirrors R5's learning-service.ts:trackProposalOutcome pattern (lines 47-106).

import { db } from "@/lib/db"

export type ProposalOutcome = "approved" | "rejected"

// ─── trackProposalOutcome ──────────────────────────────────────────────────────
//
// Records whether a proposal was approved or rejected. Called from
// approval-workflow.ts after the proposal's status has been updated.
// Writes to AiActionLog with the R7-style reasoningTrace JSON shape:
//   { itemType: proposalType, actionId: opportunityType, outcome, proposalId, timestamp }

export async function trackProposalOutcome(
  tenantId: string,
  proposalId: string,
  outcome: ProposalOutcome,
): Promise<void> {
  try {
    // Load the proposal to extract proposalType + opportunityType
    const proposal = await db.aiActionProposal.findUnique({
      where: { id: proposalId },
      select: { proposalType: true, actionData: true, title: true },
    }).catch(() => null)

    if (!proposal) {
      console.warn(`[r6-learning] trackProposalOutcome: proposal ${proposalId} not found`)
      return
    }

    // Extract the opportunityType from the proposal's actionData JSON
    let opportunityType = "unknown"
    try {
      const data = JSON.parse(proposal.actionData || "{}")
      if (typeof data.type === "string") {
        opportunityType = data.type
      } else if (typeof data.opportunityType === "string") {
        opportunityType = data.opportunityType
      } else {
        // Fall back to inferring from the title
        const title = (proposal.title || "").toLowerCase()
        if (title.includes("daily")) opportunityType = "daily_report"
        else if (title.includes("khaata") || title.includes("reminder")) opportunityType = "overdue_payment_reminder"
        else if (title.includes("cash flow") || title.includes("shortfall")) opportunityType = "cashflow_shortfall"
        else if (title.includes("gst")) opportunityType = "gst_due_soon"
        else if (title.includes("tds")) opportunityType = "tds_due_soon"
        else if (title.includes("staff") || title.includes("schedule")) opportunityType = "staff_schedule_gap"
      }
    } catch {}

    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R6",
        actionType: outcome === "approved" ? "proposal_approved" : "proposal_rejected",
        proposalId,
        behaviorMode: "responsive",
        authorityTier: "approval_gated",
        reasoningTrace: JSON.stringify({
          itemType: proposal.proposalType,
          actionId: opportunityType,
          outcome,
          proposalId,
          timestamp: new Date().toISOString(),
        }),
        result: `R6 proposal ${outcome} — ${proposal.proposalType} (${opportunityType})`,
        duration: 0,
      },
    })
  } catch (err: any) {
    console.error("[r6-learning] trackProposalOutcome failed:", err?.message || err)
  }
}

// ─── Phase 5 will add ──────────────────────────────────────────────────────────
//
// export async function computeR6Preferences(tenantId: string): Promise<void> {
//   // 1. Load 30 days of AiActionLog rows with actionType in (proposal_approved, proposal_rejected) + roleId="R6"
//   // 2. Tally approvals/rejections/occurrences per opportunityType
//   // 3. Compute approval rate per opportunity type
//   // 4. Suppress types with MIN_OCCURRENCES_FOR_SUPPRESSION (5) + rate < SUPPRESSION_APPROVAL_THRESHOLD (0.10)
//   // 5. Upsert R6BackOfficePreferences with approvedReportTypes + ignoredAnomalyTypes
// }
//
// export async function shouldSuppressOpportunity(tenantId: string, opportunityType: string): Promise<boolean> {
//   // Read R6BackOfficePreferences.ignoredAnomalyTypes + check if opportunityType is in the list
// }
