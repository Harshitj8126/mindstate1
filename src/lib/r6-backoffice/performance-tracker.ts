// src/lib/r6-backoffice/performance-tracker.ts
//
// R6 Back-Office Assistant — Phase 1B: Performance Tracker (STUB).
//
// Phase 1B: trackR6Execution is a no-op (wrapped in .catch(() => {})) because
// the R6BackOfficePerformance Prisma model is added in Phase 5.
// Phase 5 will replace this stub with the real implementation that writes
// R6BackOfficePerformance rows (costPaise, valueDeliveredPaise, sentCount,
// deliveredCount, replyCount, collectedAmountPaise, etc.).
//
// The Phase 1B audit trail is the learning-service.ts:trackProposalOutcome
// (which writes AiActionLog rows) — that's the real audit trail for Phase 1B.

// ─── trackR6Execution (Phase 1B stub — no-op) ─────────────────────────────────

export async function trackR6Execution(_proposalId: string, _result: any): Promise<void> {
  // Phase 1B: no-op. The R6BackOfficePerformance model doesn't exist yet
  // (added in Phase 5). The learning-service.ts:trackProposalOutcome is the
  // real audit trail for Phase 1B (writes AiActionLog rows on approve/reject).
  //
  // Phase 5 will replace this with:
  //   const proposal = await db.aiActionProposal.findUnique({ where: { id: proposalId } })
  //   const actionData = JSON.parse(proposal.actionData || "{}")
  //   await db.r6BackOfficePerformance.create({
  //     data: {
  //       tenantId: proposal.tenantId, proposalId,
  //       reportType: proposal.proposalType,
  //       costPaise: proposal.estimatedCostPaise || 0,
  //       valueDeliveredPaise: computeValueDelivered(proposal, actionData, result),
  //       sentCount: result.dispatched || 0,
  //       reportId: result.reportId,
  //       executedAt: new Date(),
  //       ownerApprovedAt: proposal.approvedAt,
  //       complianceType: actionData.complianceType,
  //       penaltyAvoidedPaise: actionData.complianceType === "gst_return" ? 50 * 30 * 100 : 0,
  //       anomalyType: actionData.type?.includes("anomaly") ? actionData.type : null,
  //     },
  //   })
  return
}
