// src/lib/r1-receptionist/proactive-tick-executor.ts
//
// R1 Receptionist — Phase 4: Proactive Tick Executor.
//
// After a proactive tick runs and produces AiActionProposal rows, this module:
//   - Auto-executes "auto" (autonomyTier=0) proposals directly (sends the
//     WhatsApp message, broadcasts, etc.)
//   - Notifies the owner of "notify" (autonomyTier=1) proposals via WhatsApp
//     (FYI — no action needed)
//   - Requests approval for "approve" (autonomyTier=2) proposals via WhatsApp
//     with Approve/Reject buttons
//
// When the owner taps Approve/Reject, handleProposalApprovalReply is called
// (from the WhatsApp webhook's owner-phone detection path).

import { db } from "@/lib/db"
import { sendRichResponse, sendMessage } from "@/lib/whatsapp-service"
import { approveProactiveAction, rejectProactiveAction } from "@/lib/ai-employee-proactive-service"

export async function processTickProposals(params: {
  tenantId: string
  roleId: string
  proposals: any[] // AiActionProposal rows
}): Promise<{ executed: number; notified: number; approvalRequested: number; errors: string[] }> {
  const result = { executed: 0, notified: 0, approvalRequested: 0, errors: [] as string[] }

  for (const proposal of params.proposals) {
    const autonomyTier = proposal.autonomyTier ?? 1 // default to notify
    try {
      if (autonomyTier === 0) {
        // Auto-execute
        await executeProposal(proposal)
        await db.aiActionProposal.update({
          where: { id: proposal.id },
          data: { status: "executed", executedAt: new Date() },
        })
        result.executed++
      } else if (autonomyTier === 1) {
        // Notify owner (no approval needed — just FYI)
        await notifyOwnerOfProposal(params.tenantId, proposal)
        await db.aiActionProposal.update({
          where: { id: proposal.id },
          data: { status: "approved", approvedAt: new Date(), ownerApprovedAt: new Date() },
        })
        result.notified++
      } else if (autonomyTier === 2) {
        // Request approval via WhatsApp
        await requestApprovalViaWhatsApp(params.tenantId, proposal)
        result.approvalRequested++
      }
    } catch (e: any) {
      result.errors.push(`Proposal ${proposal.id}: ${String(e?.message || e).slice(0, 200)}`)
    }
  }

  return result
}

async function executeProposal(proposal: any): Promise<void> {
  const actionData = typeof proposal.actionData === "string" ? JSON.parse(proposal.actionData || "{}") : (proposal.actionData || {})
  switch (proposal.proactiveActionType || proposal.proposalType) {
    case "reminder":
    case "appointment_reminder":
      if (actionData.customerPhone && actionData.message) {
        await sendMessage(actionData.customerPhone, actionData.message)
      }
      break
    case "broadcast":
      if (actionData.customerPhones && actionData.message) {
        for (const phone of actionData.customerPhones) {
          await sendMessage(phone, actionData.message)
        }
      }
      break
    case "waitlist_slot_open":
      // Handled by the event bus, not the proactive tick executor
      break
    case "customer_winback":
      if (actionData.customerPhone && proposal.draftedMessageText) {
        await sendMessage(actionData.customerPhone, proposal.draftedMessageText)
      }
      break
    default:
      console.warn(`[proactive-tick-executor] Unknown proposal type: ${proposal.proactiveActionType || proposal.proposalType}`)
  }
}

async function notifyOwnerOfProposal(tenantId: string, proposal: any): Promise<void> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true, whatsappNumber: true },
  })
  if (!tenant?.whatsappNumber) return

  const message = `📝 R1 (Receptionist) took an action:

${proposal.title}
${proposal.description || ""}

(Logged automatically — no action needed from you.)`

  await sendMessage(tenant.whatsappNumber, message)
}

async function requestApprovalViaWhatsApp(tenantId: string, proposal: any): Promise<void> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true, whatsappNumber: true },
  })
  if (!tenant?.whatsappNumber) return

  const message = {
    text: `🔔 R1 (Receptionist) wants to take an action:

${proposal.title}
${proposal.description || ""}

Approve or reject?`,
    rich: [
      {
        type: "buttons",
        title: "Approval needed",
        buttons: [
          { label: "✅ Approve", action: `approve_proposal:${proposal.id}` },
          { label: "❌ Reject", action: `reject_proposal:${proposal.id}` },
        ],
      },
    ],
  }
  await sendRichResponse(tenant.whatsappNumber, message, tenantId)
}

/**
 * Handle the owner's Approve/Reject button reply for a proactive proposal.
 * Called from the WhatsApp webhook when the owner taps a button.
 */
export async function handleProposalApprovalReply(params: {
  tenantId: string
  replyId: string
}): Promise<{ handled: boolean; action?: string }> {
  if (!params.replyId.startsWith("approve_proposal:") && !params.replyId.startsWith("reject_proposal:")) {
    return { handled: false }
  }

  const [action, proposalId] = params.replyId.split(":")
  const proposal = await db.aiActionProposal.findUnique({ where: { id: proposalId } })
  if (!proposal) {
    return { handled: false }
  }

  if (action === "approve_proposal") {
    await approveProactiveAction(params.tenantId, proposalId, "owner_via_whatsapp")
    return { handled: true, action: "approved" }
  }
  if (action === "reject_proposal") {
    await rejectProactiveAction(params.tenantId, proposalId, "owner_via_whatsapp", "Rejected via WhatsApp")
    return { handled: true, action: "rejected" }
  }

  return { handled: false }
}
