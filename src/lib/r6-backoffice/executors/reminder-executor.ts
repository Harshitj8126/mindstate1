// src/lib/r6-backoffice/executors/reminder-executor.ts
//
// R6 Back-Office Assistant — Phase 1B: Reminder Dispatch Executor.
//
// Called from approval-workflow.ts:routeExecution when the owner approves an
// R6 proposal with proposalType="reminder" + actionData.source="r6_backoffice".
//
// Wraps the existing reminder infrastructure (does NOT duplicate it):
//   - khaata          → kirana/khata-reminder-service.sendKhataPaymentReminders
//   - msme_escalation → msme-erp/smart-reminder-service.escalateReminders
//   - clinic          → clinic/reminder-service.dispatchPendingReminders
//   - salon           → salon-notifications.runSalonCronSweeps
//   - invoice_followup → reminder-engine.executeReminderDispatches

export async function executeR6ReminderProposal(
  proposal: any,
  actionData: any,
): Promise<{ dispatched: number; summary: string; executionResultJson?: string }> {
  const tenantId = proposal.tenantId
  const reminderType = actionData.reminderType || "khaata"

  try {
    switch (reminderType) {
      case "khaata": {
        const { sendKhataPaymentReminders } = await import("@/lib/kirana/khata-reminder-service")
        const result = await sendKhataPaymentReminders({ tenantId, dryRun: false })
        return {
          dispatched: result.remindersSent || 0,
          summary: `Khaata reminders: ${result.remindersSent} sent, ${result.whatsappFailed} failed. Total outstanding: Rs.${result.totalOutstanding}`,
          executionResultJson: JSON.stringify(result),
        }
      }
      case "msme_escalation": {
        const { escalateReminders } = await import("@/lib/msme-erp/smart-reminder-service")
        const escalated = await escalateReminders(tenantId)
        return {
          dispatched: escalated,
          summary: `MSME escalation: ${escalated} reminders dispatched across 5 levels`,
        }
      }
      case "clinic": {
        const { dispatchPendingReminders } = await import("@/lib/clinic/reminder-service")
        const dispatched = await dispatchPendingReminders()
        return {
          dispatched,
          summary: `Clinic reminders: ${dispatched} pending reminders dispatched`,
        }
      }
      case "salon": {
        const { runSalonCronSweeps } = await import("@/lib/salon-notifications")
        const result = await runSalonCronSweeps()
        const dispatched = (result.reminder_2h || 0) + (result.thankyou || 0) + (result.reactivation || 0) + (result.birthday || 0)
        return {
          dispatched,
          summary: `Salon sweeps: ${dispatched} reminders sent across 4 sweeps (reminder_2h, thankyou, reactivation, birthday)`,
        }
      }
      case "invoice_followup": {
        const { executeReminderDispatches } = await import("@/lib/reminder-engine")
        const result = await executeReminderDispatches(tenantId)
        const dispatched = (result.sent || 0) + (result.failed || 0) + (result.skipped || 0)
        return {
          dispatched,
          summary: `Invoice follow-up: ${result.sent || 0} sent, ${result.failed || 0} failed, ${result.skipped || 0} skipped`,
        }
      }
      default:
        return { dispatched: 0, summary: `Unknown reminder type: ${reminderType}` }
    }
  } catch (err: any) {
    console.error("[r6-reminder-executor] executeR6ReminderProposal failed:", err?.message || err)
    return {
      dispatched: 0,
      summary: `Reminder dispatch failed: ${err?.message || String(err)}`,
      executionResultJson: JSON.stringify({ error: String(err?.message || err).slice(0, 200) }),
    }
  }
}
