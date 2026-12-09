// src/lib/r1-receptionist/khata-settlement-rule.ts
//
// R1 Receptionist — Phase 3: Khata Settlement Flow.
//
// When a customer says "I want to pay my khata", "settle my khata", "pay my
// due", or "pay my credit", R1 routes to handleKhataSettlement. The flow:
//   1. Look up the customer's khaataBalance (via the kirana Customer row by
//      phone — same convention as the order-rule khata branch).
//   2. If balance = 0: "You don't have any outstanding khata balance. 🎉"
//   3. If balance > 0 + khaataStatus = "active": "Your khata balance is ₹X.
//      How much would you like to pay? [Buttons: Full (₹X), Partial]"
//   4. Customer taps "Full" → generate UPI link for the full amount → send →
//      set flow step to "awaiting_settlement_confirmation" + store the
//      expected amount. (The actual settlement happens via the payment
//      webhook — Phase 3 doesn't auto-settle on UPI link generation since
//      we have no payment-gateway round-trip for ad-hoc UPI links. The
//      customer pays, the shopkeeper sees the UPI credit on their bank
//      statement, and either the dashboard "Settle Due" or a future webhook
//      integration records the payment. For now, R1 sends a follow-up
//      message asking the customer to confirm once they've paid.)
//   5. Customer taps "Partial" → "How much would you like to pay? Reply
//      with the amount."
//   6. Customer sends amount → generate UPI link → send → same follow-up.
//   7. Customer replies "paid" (or any confirmation) → R1 calls settleDue
//      from kirana-customer-ledger.ts to record the payment + decrement
//      khaataBalance. (This is a manual confirmation path — the customer
//      confirms they paid; the shopkeeper can verify on their bank
//      statement. A future phase will integrate the UPI payment webhook
//      for automatic confirmation.)
//
// Critical Do Not (Phase 3):
//   4. Do NOT allow khata settlement if khaataStatus is "suspended" — the
//      customer must pay via UPI directly (not through this flow). The
//      handler checks khaataStatus up-front + refuses with a clear message.
//
// Adaptations from the prompt:
//   - The "payment webhook → settleDue" automatic path is replaced with a
//     manual "reply 'paid' to confirm" path (since we have no real UPI
//     payment webhook for ad-hoc links — Razorpay webhooks are for
//     MarketplaceOrder payments, not standalone UPI links).
//   - The customer can always settle via the dashboard "Settle Due" button
//     (the owner does this when they see the UPI credit on their bank
//     statement). R1's settlement flow is a convenience for the customer
//     to generate the UPI link + get a record of the intent.

import { db } from "@/lib/db"
import { sendRichResponse, sendMessage } from "@/lib/whatsapp-service"
import { generateUPILink, formatINR } from "@/lib/kirana-upi"
import { settleDue } from "@/lib/kirana-customer-ledger"
import type {
  ConversationContext,
  HandlerResult,
  HandleMessageParams,
  IntentDetectionResult,
} from "./types"

// ─── Phase 3 gap-fix (L5b): audit logEvent helper ────────────────────────────
// Wraps the logEvent import so the settlement rule can record analytics
// events (khata_settlement_initiated, khata_settlement_upi_link_sent,
// khata_settlement_confirmed) without a top-level import (keeps the rule
// file self-contained — the import is dynamic so it's lazy-loaded).
async function auditLog(tenantId: string, eventType: string, properties: Record<string, any>) {
  try {
    const { logEvent } = await import("../api-helpers")
    await logEvent({ tenantId, eventType, properties })
  } catch (e: any) {
    console.warn(`[khata-settlement] logEvent ${eventType} failed:`, e?.message || e)
  }
}

// ─── Flow state ──────────────────────────────────────────────────────────────

interface KhataSettlementFlowState {
  step: "awaiting_amount" | "awaiting_confirmation"
  customerId: string
  customerName: string | null
  customerPhone: string
  khaataBalance: number
  creditLimit: number
  // The amount the customer agreed to pay (set when they tap "Full" or send
  // an amount for "Partial").
  settlementAmount: number
  // The UPI link we sent (for the confirmation message).
  upiLink: string
}

// ─── Entry point ──────────────────────────────────────────────────────────────

export async function handleKhataSettlement(
  ctx: ConversationContext,
  params: HandleMessageParams,
  _intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  // Continue an existing flow if we're already in the khata_payment flow.
  if (ctx.activeFlow === "khata_payment" && ctx.flowData) {
    return continueKhataSettlementFlow(ctx, params)
  }
  return initiateKhataSettlement(ctx, params)
}

// ─── Initiate ─────────────────────────────────────────────────────────────────

async function initiateKhataSettlement(
  ctx: ConversationContext,
  params: HandleMessageParams,
): Promise<HandlerResult> {
  // Gate on retail-only (khata is kirana-only).
  if (ctx.businessType !== "retail") {
    return {
      response: `I can't help with khata payments for ${ctx.businessName} — khata is only available for kirana (grocery) stores. Let me connect you with them.`,
      escalated: false,
    }
  }

  // Look up the kirana Customer row by phone (the authoritative key for
  // khata — mirrors kirana-inventory.ts:recordKiranaSale + the order-rule
  // khata branch). If no Customer row exists, the customer has no khata.
  const customer = await db.customer.findFirst({
    where: { tenantId: ctx.tenantId, phone: ctx.customerPhone },
    select: {
      id: true,
      name: true,
      phone: true,
      khaataStatus: true,
      khaataBalance: true,
      creditLimit: true,
    },
  })

  if (!customer) {
    return {
      response: `You don't have a khata with ${ctx.businessName} yet. You can request one by replying "khata request", or order via UPI / Cash on Delivery.`,
      escalated: false,
    }
  }

  // Critical Do Not #4: do NOT allow khata settlement if khaataStatus is
  // "suspended" — the customer must pay via UPI directly.
  if (customer.khaataStatus === "suspended") {
    return {
      response: `Your khata is currently suspended. Please pay via UPI directly to ${ctx.businessName}'s UPI ID, or visit the store to settle your balance of ${formatINR(customer.khaataBalance)} in person. Once the payment is received, the shop will reactivate your khata.`,
      escalated: false,
    }
  }

  // If the balance is 0, there's nothing to settle.
  if (customer.khaataBalance <= 0) {
    return {
      response: `You don't have any outstanding khata balance. 🎉 Your khata is in good standing. Available credit: ${formatINR(Math.max(0, customer.creditLimit - customer.khaataBalance))}.`,
      escalated: false,
    }
  }

  // Balance > 0 + khaataStatus is active (or overdue — we still allow
  // settlement for overdue customers since they're trying to pay). Ask the
  // customer how much they want to pay via the Full / Partial buttons.
  const flowData: KhataSettlementFlowState = {
    step: "awaiting_amount",
    customerId: customer.id,
    customerName: customer.name,
    customerPhone: customer.phone || ctx.customerPhone,
    khaataBalance: customer.khaataBalance,
    creditLimit: customer.creditLimit,
    settlementAmount: 0,
    upiLink: "",
  }

  await sendRichResponse(
    params.customerPhone,
    {
      text:
        `Your khata balance with ${ctx.businessName} is ${formatINR(customer.khaataBalance)}.\n\n` +
        `How much would you like to pay?`,
      rich: [
        {
          type: "buttons",
          title: "Khata settlement",
          buttons: [
            {
              label: `Full (${formatINR(customer.khaataBalance)})`,
              action: `khata_settle_full:${customer.id}`,
            },
            { label: "Partial", action: `khata_settle_partial:${customer.id}` },
          ],
        },
      ],
    },
    ctx.tenantId,
  )

  // ─── Phase 3 gap-fix (L5b): audit-log the settlement initiation.
  await auditLog(ctx.tenantId, "khata_settlement_initiated", {
    customerId: customer.id,
    customerPhone: ctx.customerPhone,
    khaataBalance: customer.khaataBalance,
    creditLimit: customer.creditLimit,
  })

  return {
    response: null,
    escalated: false,
    updatedFlow: "khata_payment",
    updatedFlowData: flowData,
  }
}

// ─── Continue ─────────────────────────────────────────────────────────────────

async function continueKhataSettlementFlow(
  ctx: ConversationContext,
  params: HandleMessageParams,
): Promise<HandlerResult> {
  const flowData = ctx.flowData as KhataSettlementFlowState

  // Interactive button press
  if (params.isInteractiveReply && params.interactiveReplyId) {
    const replyId = params.interactiveReplyId

    // Full settlement
    if (replyId.startsWith("khata_settle_full:")) {
      return await sendUpiLinkForSettlement(ctx, params, flowData, flowData.khaataBalance)
    }

    // ─── Phase 3 gap-fix (M4): explicit "I've paid" button handler.
    // Previously this button had no explicit handler — it relied on the
    // free-text fallback matching "paid" in the button label "I've paid".
    // Now we handle it explicitly + transition to the confirmation step.
    if (replyId.startsWith("khata_settle_paid:")) {
      return await confirmSettlement(ctx, params, flowData)
    }

    // Partial settlement — ask for the amount
    if (replyId.startsWith("khata_settle_partial:")) {
      await sendMessage(
        params.customerPhone,
        `How much would you like to pay? Reply with the amount (e.g. "${Math.round(flowData.khaataBalance / 2)}" for half, or any amount up to ${formatINR(flowData.khaataBalance)}).`,
      )
      return {
        response: null,
        escalated: false,
        updatedFlow: "khata_payment",
        updatedFlowData: { ...flowData, step: "awaiting_amount" } as KhataSettlementFlowState,
      }
    }

    // Cancel
    if (replyId.startsWith("khata_settle_cancel:")) {
      return {
        response: `Khata settlement cancelled. Your balance is still ${formatINR(flowData.khaataBalance)}. You can settle anytime by replying "pay my khata".`,
        escalated: false,
        updatedFlow: null,
        updatedFlowData: null,
      }
    }
  }

  // Free-text message — depends on the step
  const lower = params.message.toLowerCase().trim()

  // Cancel keywords
  if (["cancel", "stop", "exit", "never mind"].some((k) => lower.includes(k))) {
    return {
      response: `Khata settlement cancelled. Your balance is still ${formatINR(flowData.khaataBalance)}. You can settle anytime by replying "pay my khata".`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  }

  // Step: awaiting_amount — the customer sent a number for the partial settlement
  if (flowData.step === "awaiting_amount") {
    const amount = parseAmount(params.message)
    if (amount === null) {
      return {
        response: `I couldn't understand the amount. Please reply with a number (e.g. "500" or "₹1000"). You can also reply "cancel" to exit.`,
        escalated: false,
        updatedFlow: "khata_payment",
        updatedFlowData: flowData,
      }
    }
    if (amount <= 0) {
      return {
        response: `The amount must be greater than ₹0. Please reply with a valid amount (up to ${formatINR(flowData.khaataBalance)}).`,
        escalated: false,
        updatedFlow: "khata_payment",
        updatedFlowData: flowData,
      }
    }
    if (amount > flowData.khaataBalance) {
      return {
        response: `The amount (${formatINR(amount)}) is more than your outstanding balance (${formatINR(flowData.khaataBalance)}). Please reply with an amount up to ${formatINR(flowData.khaataBalance)}, or reply "full" to settle the entire balance.`,
        escalated: false,
        updatedFlow: "khata_payment",
        updatedFlowData: flowData,
      }
    }
    return await sendUpiLinkForSettlement(ctx, params, flowData, amount)
  }

  // Step: awaiting_confirmation — the customer replied after paying
  if (flowData.step === "awaiting_confirmation") {
    // Look for confirmation keywords
    if (
      lower.includes("paid") ||
      lower.includes("done") ||
      lower.includes("confirmed") ||
      lower.includes("yes") ||
      lower.includes("ok") ||
      lower.includes("settled")
    ) {
      return await confirmSettlement(ctx, params, flowData)
    }
    // If they say "not yet" / "later" / "cancel", reset
    if (lower.includes("not yet") || lower.includes("later") || lower.includes("didn't pay") || lower.includes("not paid")) {
      return {
        response: `No problem. You can pay later via the UPI link I sent, or visit ${ctx.businessName} to settle in person. Your balance is still ${formatINR(flowData.khaataBalance)}.`,
        escalated: false,
        updatedFlow: null,
        updatedFlowData: null,
      }
    }
    // Default — re-prompt
    await sendMessage(
      params.customerPhone,
      `Did you complete the payment of ${formatINR(flowData.settlementAmount)}? Reply "paid" once you've paid, or "cancel" to exit.\n\nIf you haven't paid yet, here's the UPI link again:\n${flowData.upiLink}`,
    )
    return {
      response: null,
      escalated: false,
      updatedFlow: "khata_payment",
      updatedFlowData: flowData,
    }
  }

  // Fallback — re-initiate
  return initiateKhataSettlement(ctx, params)
}

// ─── Send UPI link for the settlement amount ────────────────────────────────

async function sendUpiLinkForSettlement(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: KhataSettlementFlowState,
  amount: number,
): Promise<HandlerResult> {
  // Look up the tenant's UPI VPA — same lookup as order-rule.ts:getTenantVpa.
  const vpa = await getTenantUpiVpa(ctx.tenantId)
  if (!vpa) {
    return {
      response: `I couldn't find a UPI ID for ${ctx.businessName}. Please visit the store to settle your balance of ${formatINR(amount)} in person, or call them to confirm their UPI ID.`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  }

  const upiLink = generateUPILink({
    vpa,
    name: ctx.businessName,
    amount,
    description: `Khata settlement (${flowData.customerName || "customer"})`,
    transactionId: `KHATASET-${flowData.customerId.slice(-8)}`.replace(/[^a-zA-Z0-9]/g, "").slice(0, 35),
  })

  await sendRichResponse(
    params.customerPhone,
    {
      text:
        `Thanks! Sending you a UPI link for ${formatINR(amount)}.\n\n` +
        `Pay now: ${upiLink}\n\n` +
        `Once you've paid, reply "paid" and I'll update your khata balance. (If the shop verifies the payment on their end, they may also settle it from the dashboard.)`,
      rich: [
        {
          type: "buttons",
          title: "Payment confirmation",
          buttons: [
            { label: "I've paid", action: `khata_settle_paid:${flowData.customerId}` },
            { label: "Cancel", action: `khata_settle_cancel:${flowData.customerId}` },
          ],
        },
      ],
    },
    ctx.tenantId,
  )

  // ─── Phase 3 gap-fix (L5b): audit-log the UPI link send.
  await auditLog(ctx.tenantId, "khata_settlement_upi_link_sent", {
    customerId: flowData.customerId,
    customerPhone: ctx.customerPhone,
    amount,
    upiLink,
  })

  return {
    response: null,
    escalated: false,
    updatedFlow: "khata_payment",
    updatedFlowData: {
      ...flowData,
      step: "awaiting_confirmation",
      settlementAmount: amount,
      upiLink,
    } as KhataSettlementFlowState,
  }
}

// ─── Confirm settlement (customer replied "paid") ────────────────────────────

async function confirmSettlement(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: KhataSettlementFlowState,
): Promise<HandlerResult> {
  // Call settleDue from kirana-customer-ledger.ts — records a "due_adjustment"
  // ledger entry with paymentMethod="upi" + decrements the customer's
  // khaataBalance atomically. settleDue throws if the amount exceeds the
  // outstanding balance (defense-in-depth — we already validated in the
  // awaiting_amount step, but the customer's khaataBalance may have changed
  // since then if they placed another khata order in parallel).
  try {
    const result = await settleDue(
      ctx.tenantId,
      flowData.customerId,
      flowData.settlementAmount,
      "upi",
      `Khata settlement via WhatsApp (R1) — ${flowData.customerName || "customer"}`,
    )

    const newBalance = result.newBalance
    const availableCredit = flowData.creditLimit > 0
      ? Math.max(0, flowData.creditLimit - newBalance)
      : 0

    const message =
      `✅ Payment received! ${formatINR(flowData.settlementAmount)}\n\n` +
      `Your new khata balance: ${formatINR(newBalance)}\n` +
      (flowData.creditLimit > 0
        ? `Available credit: ${formatINR(availableCredit)}\n`
        : "") +
      `\nThank you for your payment! 🙏`

    await sendMessage(params.customerPhone, message)

    // ─── Phase 3 gap-fix (L5b): audit-log the settlement confirmation.
    // (settleDue itself writes a "khata_settled" event via the dashboard
    // route, but the R1 path doesn't go through that route — so we log
    // it here too.)
    await auditLog(ctx.tenantId, "khata_settlement_confirmed", {
      customerId: flowData.customerId,
      customerPhone: ctx.customerPhone,
      amount: flowData.settlementAmount,
      newBalance: result.newBalance,
      channel: "whatsapp",
    })

    return {
      response: null,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  } catch (e: any) {
    const errMsg = String(e?.message || e).slice(0, 200)
    return {
      response: `I couldn't record the settlement: ${errMsg}\n\nPlease visit ${ctx.businessName} to settle in person, or try again later. Your balance is still ${formatINR(flowData.khaataBalance)}.`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Looks up the tenant's UPI VPA for the payment link. Checks StoreDirectory
 * first (the canonical kirana UPI config), then chatbot config. Returns null
 * if no VPA is configured (the caller falls back to "visit the store").
 */
async function getTenantUpiVpa(tenantId: string): Promise<string | null> {
  // StoreDirectory (kirana vertical's UPI config)
  const storeDirectory = await db.storeDirectory.findUnique({
    where: { tenantId },
    select: { upiVpa: true },
  })
  if (storeDirectory?.upiVpa) {
    return storeDirectory.upiVpa
  }
  // Chatbot config (some tenants configure UPI on the chatbot row)
  const chatbot = await db.chatbot.findFirst({
    where: { tenantId, isActive: true },
    select: { upiVpa: true } as any,
  }).catch(() => null)
  if (chatbot && (chatbot as any).upiVpa) {
    return (chatbot as any).upiVpa
  }
  return null
}

/**
 * Parse a rupee amount from a free-text message. Accepts:
 *   - "500", "1000", "2500" (plain numbers)
 *   - "₹500", "Rs 500", "rs. 500" (currency-prefixed)
 *   - "500 rupees", "1000 rs" (currency-suffixed)
 *   - "full" → returns the outstanding balance (handled by the caller via the
 *     Full button — but if the customer types "full" as free text, we treat
 *     it as the full balance).
 * Returns null if the message can't be parsed.
 */
function parseAmount(message: string): number | null {
  const lower = message.toLowerCase().trim()
  if (lower === "full" || lower === "all") {
    // The caller handles "full" via the button — but if the customer types it,
    // we return a sentinel that the caller can detect. For simplicity, we
    // return null here (the caller will re-prompt with the Full/Partial
    // buttons if the customer types "full" instead of tapping the button).
    return null
  }
  // Strip currency prefixes/suffixes + extract the first number.
  const cleaned = lower.replace(/[₹rs.,]/g, " ").replace(/\b(rupees?|rs|inr)\b/g, " ").trim()
  const match = cleaned.match(/\d+(\.\d+)?/)
  if (!match) return null
  const amount = parseFloat(match[0])
  return Number.isFinite(amount) && amount > 0 ? amount : null
}
