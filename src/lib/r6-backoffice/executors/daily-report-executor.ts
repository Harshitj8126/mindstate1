// src/lib/r6-backoffice/executors/daily-report-executor.ts
//
// R6 Back-Office Assistant — Phase 1B: Daily Report Executor.
//
// Called from approval-workflow.ts:routeExecution when the owner approves an
// R6 proposal with proposalType="report" + actionData.source="r6_backoffice".
// Wraps composeDailyBackOfficeReport from daily-report-composer.ts.

export async function executeR6DailyReportProposal(
  proposal: any,
  _actionData: any,
): Promise<{ reportId: string; summary: string; executionResultJson: string }> {
  const { composeDailyBackOfficeReport } = await import("../daily-report-composer")
  const { reportId, summary } = await composeDailyBackOfficeReport(proposal.tenantId)
  return {
    reportId,
    summary,
    executionResultJson: JSON.stringify({ reportId, summary: summary.slice(0, 500) }),
  }
}
