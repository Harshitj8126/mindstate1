// src/lib/r1-receptionist/khata-request-rule.ts
//
// R1 Receptionist — Phase 3 gap-fix: Khata Request Flow.
//
// When a customer says "I want to start a khata with you", "open a khaata",
// "apply for khata", or "can I get a khata", R1 routes to handleKhataRequest.
// The flow:
//   1. Gate on retail (khata is kirana-only).
//   2. Look up the kirana Customer row by phone. If no Customer row exists,
//      R1 creates one (the khata request flow needs a Customer row to attach
//      the KhataRequest to). The Customer.khaataStatus starts at "none".
//   3. Ask the customer for the requested credit limit ("What credit limit
//      would you like? (e.g. ₹5,000 per month)").
//   4. Customer sends the amount → call requestKhata from khata-request-service.
//      requestKhata enforces all the gates (tenant.khaataEnabled, retail,
//      no duplicate pending/approved request, khaataStatus not already active,
//      requestedLimit in [₹500, ₹50,000]).
//   5. On success: "Request sent! {businessName} will review it shortly."
//   6. On failure (e.g. already has a pending request): surface the friendly
//      error message + offer to pay via UPI / COD in the meantime.
//
// This closes the request flow loop: customer → R1 → KhataRequest created →
// owner sees in dashboard's Pending Requests sub-tab → owner approves →
// customer gets WhatsApp confirmation → customer can now order on khata.
//
// Critical Do Not (Phase 1A + 3):
//   - Do NOT allow khata for non-retail tenants (requestKhata enforces this).
//   - Do NOT allow khata if tenant.khaataEnabled is false (requestKhata throws).
//   - Do NOT create duplicate KhataRequest rows (requestKhata checks first).

import { db } from "@/lib/db"
import { sendMessage } from "@/lib/whatsapp-service"
import { formatINR } from "@/lib/kirana-upi"
import {
  requestKhata,
  MIN_ONLINE_KHATA_LIMIT,
  MAX_ONLINE_KHATA_LIMIT,
} from "@/lib/kirana/khata-request-service"
import type {
  ConversationContext,
  HandlerResult,
  HandleMessageParams,
  IntentDetectionResult,
} from "./types"

// ─── Flow state ──────────────────────────────────────────────────────────────

interface KhataRequestFlowState {
  step: "awaiting_limit"
  // The Customer.id we resolved (or created) for this phone. Used to call
  // requestKhata once we have the requested limit.
  customerId: string
  customerName: string | null
  customerPhone: string
}

// ─── Entry point ──────────────────────────────────────────────────────────────

export async function handleKhataRequest(
  ctx: ConversationContext,
  params: HandleMessageParams,
  _intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  // Continue an existing flow if we're already in the khata_request flow.
  if (ctx.activeFlow === "khata_request" && ctx.flowData) {
    return continueKhataRequestFlow(ctx, params)
  }
  return initiateKhataRequest(ctx, params)
}

// ─── Initiate ─────────────────────────────────────────────────────────────────

async function initiateKhataRequest(
  ctx: ConversationContext,
  params: HandleMessageParams,
): Promise<HandlerResult> {
  // Gate on retail-only (khata is kirana-only).
  if (ctx.businessType !== "retail") {
    return {
      response: `I can't help with khata requests for ${ctx.businessName} — khata is only available for kirana (grocery) stores. Let me connect you with them.`,
      escalated: false,
    }
  }

  // Look up the kirana Customer row by phone (the authoritative key for
  // khata — mirrors kirana-inventory.ts:recordKiranaSale + the order-rule
  // khata branch + the khata settlement rule). If no Customer row exists,
  // create one with khaataStatus="none" (the khata request flow needs a
  // Customer row to attach the KhataRequest to).
  let customer = await db.customer.findFirst({
    where: { tenantId: ctx.tenantId, phone: ctx.customerPhone },
    select: { id: true, name: true, phone: true, khaataStatus: true },
  })
  if (!customer) {
    customer = await db.customer.create({
      data: {
        tenantId: ctx.tenantId,
        name: ctx.customer?.name || ctx.customerPhone,
        phone: ctx.customerPhone,
        khaataStatus: "none",
      },
      select: { id: true, name: true, phone: true, khaataStatus: true },
    })
  }

  // If the customer already has an active khata, no need to request a new one.
  if (customer.khaataStatus === "active") {
    return {
      response: `You already have an active khata with ${ctx.businessName}! 🎉 Your credit limit is set. You can order on khata anytime — just say "I want 2kg rice" and pick "Khata (Credit)" as the payment method.`,
      escalated: false,
    }
  }

  // Ask the customer for the requested credit limit.
  await sendMessage(
    params.customerPhone,
    `Great! I'll send a khata (credit account) request to ${ctx.businessName}. They'll review and approve it. You'll get a WhatsApp message once your khata is active.\n\n` +
    `What credit limit would you like? (e.g. "${formatINR(5000)} per month"). ` +
    `The minimum is ${formatINR(MIN_ONLINE_KHATA_LIMIT)} and the maximum is ${formatINR(MAX_ONLINE_KHATA_LIMIT)} for online khata.\n\n` +
    `Reply with the amount (e.g. "5000"), or "cancel" to exit.`,
  )

  return {
    response: null,
    escalated: false,
    updatedFlow: "khata_request",
    updatedFlowData: {
      step: "awaiting_limit",
      customerId: customer.id,
      customerName: customer.name,
      customerPhone: customer.phone || ctx.customerPhone,
    } as KhataRequestFlowState,
  }
}

// ─── Continue ─────────────────────────────────────────────────────────────────

async function continueKhataRequestFlow(
  ctx: ConversationContext,
  params: HandleMessageParams,
): Promise<HandlerResult> {
  const flowData = ctx.flowData as KhataRequestFlowState

  // Cancel keywords
  const lower = params.message.toLowerCase().trim()
  if (["cancel", "stop", "exit", "never mind"].some((k) => lower.includes(k))) {
    return {
      response: `Khata request cancelled. You can request one anytime by replying "I want to start a khata", or order via UPI / Cash on Delivery.`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  }

  // Step: awaiting_limit — the customer sent an amount
  if (flowData.step === "awaiting_limit") {
    const amount = parseAmount(params.message)
    if (amount === null) {
      return {
        response: `I couldn't understand the amount. Please reply with a number (e.g. "5000" or "₹5000"). The minimum is ${formatINR(MIN_ONLINE_KHATA_LIMIT)} and the maximum is ${formatINR(MAX_ONLINE_KHATA_LIMIT)} for online khata. Reply "cancel" to exit.`,
        escalated: false,
        updatedFlow: "khata_request",
        updatedFlowData: flowData,
      }
    }
    if (amount < MIN_ONLINE_KHATA_LIMIT) {
      return {
        response: `The credit limit must be at least ${formatINR(MIN_ONLINE_KHATA_LIMIT)} for online khata. Please reply with a higher amount, or "cancel" to exit.`,
        escalated: false,
        updatedFlow: "khata_request",
        updatedFlowData: flowData,
      }
    }
    if (amount > MAX_ONLINE_KHATA_LIMIT) {
      return {
        response: `The credit limit cannot exceed ${formatINR(MAX_ONLINE_KHATA_LIMIT)} for online khata. Please reply with a lower amount, or "cancel" to exit.`,
        escalated: false,
        updatedFlow: "khata_request",
        updatedFlowData: flowData,
      }
    }

    // Submit the request via the khata-request-service. requestKhata
    // enforces all the gates (tenant.khaataEnabled, retail, no duplicate
    // pending/approved request, khaataStatus not already active).
    try {
      await requestKhata({
        tenantId: ctx.tenantId,
        customerId: flowData.customerId,
        customerPhone: flowData.customerPhone,
        customerName: flowData.customerName || flowData.customerPhone,
        requestedLimit: amount,
      })
      await sendMessage(
        params.customerPhone,
        `✅ Khata request sent! ${ctx.businessName} will review it shortly.\n\n` +
        `Requested credit limit: ${formatINR(amount)}/month\n\n` +
        `You'll get a WhatsApp message once your khata is approved. Until then, you can still order via UPI or Cash on Delivery. 🙏`,
      )
      return {
        response: null,
        escalated: false,
        updatedFlow: null,
        updatedFlowData: null,
      }
    } catch (e: any) {
      const errMsg = String(e?.message || e).slice(0, 300)
      // If the error is "khata not enabled" or "already has a pending request",
      // surface a friendly message + offer UPI/COD.
      if (/not enabled|retail|already|pending|approved|active/i.test(errMsg)) {
        return {
          response: `I couldn't submit your khata request: ${errMsg}\n\nYou can still order via UPI or Cash on Delivery in the meantime.`,
          escalated: false,
          updatedFlow: null,
          updatedFlowData: null,
        }
      }
      // Unknown error — log + apologize.
      console.error("[r1-khata-request] requestKhata failed:", e)
      return {
        response: `I couldn't submit your khata request. Please try again later or visit ${ctx.businessName} in person. (Error: ${errMsg})`,
        escalated: false,
        updatedFlow: null,
        updatedFlowData: null,
      }
    }
  }

  // Fallback — re-initiate
  return initiateKhataRequest(ctx, params)
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Parse a rupee amount from a free-text message. Accepts:
 *   - "500", "1000", "2500" (plain numbers)
 *   - "₹500", "Rs 500", "rs. 500" (currency-prefixed)
 *   - "500 rupees", "1000 rs" (currency-suffixed)
 *   - "5000 per month", "5000/month" (limit suffixes — stripped before parsing)
 * Returns null if the message can't be parsed.
 */
function parseAmount(message: string): number | null {
  // Strip "per month" / "/month" / "monthly" suffixes + currency markers.
  const cleaned = message
    .toLowerCase()
    .replace(/\b(per\s*month|\/month|monthly|month)\b/g, " ")
    .replace(/[₹rs,.]/g, " ")
    .replace(/\b(rupees?|rs|inr)\b/g, " ")
    .trim()
  const match = cleaned.match(/\d+(\.\d+)?/)
  if (!match) return null
  const amount = parseFloat(match[0])
  return Number.isFinite(amount) && amount > 0 ? amount : null
}
