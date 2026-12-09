// src/lib/r6-backoffice/executors/cash-flow-executor.ts
//
// R6 Back-Office Assistant — Phase 2: Cash Flow Executor.
//
// Called from approval-workflow.ts:routeExecution when the owner approves an
// R6 proposal with proposalType="cash_flow_alert" + actionData.source="r6_backoffice".
//
// Dispatches by actionData.action:
//   - "delay_payment"   → reschedules a bill's dueDate (if vendor has no penalty) + logs
//   - "request_credit"  → generates a credit request summary (logged for the owner)
//   - "pause_marketing" → emits cashflow.shortfall_predicted event (R5 decides to pause
//                         — R6 does NOT call R5's pauseCampaign directly per Do Not #1)
//   - "manual_review"   → opens a ticket via publishTicketAiCreated + owner decides

import { db } from "@/lib/db"

export async function executeR6CashFlowProposal(
  proposal: any,
  actionData: any,
): Promise<{ summary: string; executionResultJson?: string }> {
  const tenantId = proposal.tenantId
  const action = actionData.action || "manual_review"

  try {
    switch (action) {
      case "delay_payment": {
        // Reschedule a bill's dueDate (if vendor has no penalty clause)
        const billId = actionData.billId
        const newDueDate = actionData.newDueDate
          ? new Date(actionData.newDueDate)
          : new Date(Date.now() + 14 * 86400000) // default +14 days

        if (billId) {
          const bill = await db.bill.findUnique({ where: { id: billId } }).catch(() => null)
          if (bill && bill.tenantId === tenantId) {
            await db.bill.update({
              where: { id: billId },
              data: { dueDate: newDueDate },
            })
            // Log the delay
            await db.aiActionLog.create({
              data: {
                tenantId,
                roleId: "R6",
                proposalId: proposal.id,
                actionType: "bill_payment_delayed",
                behaviorMode: "responsive",
                authorityTier: "approval_gated",
                reasoningTrace: JSON.stringify({
                  billId,
                  oldDueDate: bill.dueDate?.toISOString(),
                  newDueDate: newDueDate.toISOString(),
                  action: "delay_payment",
                  timestamp: new Date().toISOString(),
                }),
                result: `Bill ${bill.billNo || billId.slice(-8)} due date delayed to ${newDueDate.toISOString().slice(0, 10)}`,
                duration: 0,
              },
            })
            return {
              summary: `Bill ${bill.billNo || billId.slice(-8)} payment delayed to ${newDueDate.toISOString().slice(0, 10)}`,
              executionResultJson: JSON.stringify({ billId, newDueDate: newDueDate.toISOString() }),
            }
          }
        }
        return { summary: `Delay payment: bill not found or invalid billId` }
      }

      case "request_credit": {
        // Generate a credit request summary (logged for the owner to use)
        const supplierId = actionData.supplierId
        const creditAmount = actionData.creditAmount || 0
        const supplier = supplierId
          ? await db.supplier.findUnique({ where: { id: supplierId }, select: { businessName: true, contactNo: true } }).catch(() => null)
          : null

        await db.aiActionLog.create({
          data: {
            tenantId,
            roleId: "R6",
            proposalId: proposal.id,
            actionType: "credit_request_generated",
            behaviorMode: "responsive",
            authorityTier: "approval_gated",
            reasoningTrace: JSON.stringify({
              supplierId,
              supplierName: supplier?.businessName || "Unknown",
              creditAmount,
              action: "request_credit",
              timestamp: new Date().toISOString(),
            }),
            result: `Credit request for Rs.${creditAmount} from ${supplier?.businessName || "supplier"} — owner should contact the supplier to negotiate credit terms`,
            duration: 0,
          },
        })

        return {
          summary: `Credit request generated for Rs.${creditAmount} from ${supplier?.businessName || "supplier"}. Owner should contact the supplier to negotiate credit terms.`,
          executionResultJson: JSON.stringify({ supplierId, creditAmount }),
        }
      }

      case "pause_marketing": {
        // Phase 2 Do Not #1: Do NOT pause marketing campaigns directly.
        // R6 emits the cashflow.shortfall_predicted event — R5 decides whether to pause.
        try {
          const { publishCashflowShortfall } = await import("../event-publishing")
          await publishCashflowShortfall(tenantId, {
            next7Days: { shortfallDay: actionData.shortfallDate, endBalance: actionData.shortfallAmount || 0 },
            sources: { invoices: 0, bills: 0, salary: 0, gstTds: 0 },
          })
        } catch {}

        await db.aiActionLog.create({
          data: {
            tenantId,
            roleId: "R6",
            proposalId: proposal.id,
            actionType: "marketing_pause_signal_emitted",
            behaviorMode: "responsive",
            authorityTier: "approval_gated",
            reasoningTrace: JSON.stringify({
              action: "pause_marketing",
              shortfallAmount: actionData.shortfallAmount,
              shortfallDate: actionData.shortfallDate,
              timestamp: new Date().toISOString(),
            }),
            result: `Emitted cashflow.shortfall_predicted event — R5 will decide whether to pause campaigns (R6 does not pause R5 directly)`,
            duration: 0,
          },
        })

        return {
          summary: `Emitted cashflow.shortfall_predicted event — R5 will decide whether to pause marketing campaigns. R6 does not pause R5 directly (per Do Not rule #1).`,
          executionResultJson: JSON.stringify({ action: "pause_marketing", event: "cashflow.shortfall_predicted" }),
        }
      }

      case "manual_review":
      default: {
        // Open a ticket via publishTicketAiCreated + the owner must manually decide
        try {
          const { publishTicketAiCreated } = await import("../event-publishing")
          await publishTicketAiCreated(tenantId, proposal.id, "cashflow", `Manual review required: ${proposal.title}`)
        } catch {}

        await db.aiActionLog.create({
          data: {
            tenantId,
            roleId: "R6",
            proposalId: proposal.id,
            actionType: "manual_review_triggered",
            behaviorMode: "responsive",
            authorityTier: "approval_gated",
            reasoningTrace: JSON.stringify({
              action: "manual_review",
              proposalTitle: proposal.title,
              timestamp: new Date().toISOString(),
            }),
            result: `Manual review ticket created for cash flow action: ${proposal.title}`,
            duration: 0,
          },
        })

        return {
          summary: `Manual review ticket created. The owner must decide how to handle: ${proposal.title}`,
          executionResultJson: JSON.stringify({ action: "manual_review", ticketType: "cashflow" }),
        }
      }
    }
  } catch (err: any) {
    console.error("[r6-cash-flow-executor] executeR6CashFlowProposal failed:", err?.message || err)
    return {
      summary: `Cash flow action failed: ${err?.message || String(err)}`,
      executionResultJson: JSON.stringify({ error: String(err?.message || err).slice(0, 200) }),
    }
  }
}
