// src/lib/copilot/tool-handlers.ts
//
// Phase E3 — In-process executors for every wired Copilot tool.
//
// This file maps `handlerRef` strings to executor functions that call the
// underlying lib services DIRECTLY (no HTTP hop). The catalogue's
// `makeExecutor` looks up the handler by `handlerRef` and calls it.
//
// Each handler signature:
//   (tenantId: string, args: any, ctx?: ToolExecutionContext) => Promise<ToolResult>
//
// The handlers are tenant-scoped — they always filter by `tenantId` so a
// Copilot can never accidentally operate another tenant's data.
//
// Used by:
//   - src/lib/copilot/tool-catalogue.ts → makeExecutor()
//   - src/lib/copilot/agent-loop.ts → executeCopilotTool()
//
// See: backups/AI-COPILOT-ENTERPRISE-20261007/MASTER-PROMPT.md (Phase E3)

import type { ToolResult } from "../tool-registry"
import type { ToolExecutionContext } from "./tool-catalogue"
import { db } from "../db"

// ─── Handler registry ──────────────────────────────────────────────────────
//
// Keyed by handlerRef. The handlerRef format is:
//   "service:<lib-path>#<function-name>"  → calls a lib function directly
//   "api/<path>#<verb>"                    → calls an in-process API handler
//   "terminal:<kind>"                     → terminal tool (finish/ask_user)
//   "legacy:<name>"                        → legacy in-memory registry tool
//   "frontend:navigate"                    → emits a socket event (Phase E4)
//
// For Phase E3, we register handlers for the "service:" prefix. The "api/"
// stubs from generate-capability-map.ts stay as stubs until they're
// explicitly wired here (the catalogue falls back to "not yet wired" for
// any handlerRef not in this map).

export type ToolHandler = (tenantId: string, args: any, ctx?: ToolExecutionContext) => Promise<ToolResult>

const handlers: Record<string, ToolHandler> = {}

export function registerToolHandler(handlerRef: string, handler: ToolHandler) {
  handlers[handlerRef] = handler
}

export function getToolHandler(handlerRef: string): ToolHandler | undefined {
  return handlers[handlerRef]
}

export function listWiredHandlerRefs(): string[] {
  return Object.keys(handlers)
}

// ═══════════════════════════════════════════════════════════════════════════
// ASSET PROMOTION (8 tools) — closes the user's exact "5% discount" gap
// ═══════════════════════════════════════════════════════════════════════════

registerToolHandler("service:asset-promotion/list_audiences", async (tenantId) => {
  try {
    const { getAudienceSizes, getMonthlySendUsage } = await import("../asset-promotion-service")
    const { getPlanConfig } = await import("../api-helpers")
    const [sizes, used] = await Promise.all([getAudienceSizes(tenantId), getMonthlySendUsage(tenantId)])
    const limit = getPlanConfig((await db.tenant.findUnique({ where: { id: tenantId }, select: { planTier: true } }))?.planTier || "growth").assetPromoSendLimit
    return {
      success: true,
      data: {
        followers: sizes.followers,
        pastInquirers: sizes.pastInquirers,
        combined: sizes.combined,
        monthlySendLimit: limit,
        monthlySendsUsed: used,
        monthlySendsRemaining: Math.max(0, limit - used),
      },
    }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to list audiences" }
  }
})

registerToolHandler("service:asset-promotion/estimate_audience", async (tenantId, args) => {
  try {
    const { getTargetedAudienceSize } = await import("../asset-promotion-service")
    const { calculatePromoCost, formatPaiseAsInr } = await import("../asset-promotion-pricing")
    const { getWalletBalance } = await import("../asset-promotion-wallet")
    const audienceSize = await getTargetedAudienceSize(tenantId, args || {})
    const cost = calculatePromoCost(audienceSize)
    const walletBalance = await getWalletBalance(tenantId)
    return {
      success: true,
      data: {
        audienceSize,
        costEstimate: {
          perSendPaise: cost.perSendPaise,
          perSendInr: formatPaiseAsInr(cost.perSendPaise),
          subtotalPaise: cost.subtotalPaise,
          subtotalInr: formatPaiseAsInr(cost.subtotalPaise),
          platformFeePaise: cost.platformFeePaise,
          platformFeeInr: formatPaiseAsInr(cost.platformFeePaise),
          totalPaise: cost.totalPaise,
          totalInr: formatPaiseAsInr(cost.totalPaise),
        },
        walletBalancePaise: walletBalance,
        walletBalanceInr: formatPaiseAsInr(walletBalance),
        additionalPaymentNeededPaise: Math.max(0, cost.totalPaise - walletBalance),
      },
    }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to estimate audience" }
  }
})

registerToolHandler("service:asset-promotion/list_templates", async () => {
  try {
    const { PROMOTION_TEMPLATES } = await import("../asset-promotion-templates")
    return { success: true, data: { templates: PROMOTION_TEMPLATES } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to list templates" }
  }
})

registerToolHandler("service:asset-promotion/wallet_balance", async (tenantId) => {
  try {
    const { getOrCreateWallet, listWalletTxns } = await import("../asset-promotion-wallet")
    const { formatPaiseAsInr } = await import("../asset-promotion-pricing")
    const wallet = await getOrCreateWallet(tenantId)
    const txns = await listWalletTxns(wallet.id, 20)
    return {
      success: true,
      data: {
        wallet: { balancePaise: wallet.balancePaise, balanceInr: formatPaiseAsInr(wallet.balancePaise) },
        txns: txns.map((t: any) => ({
          id: t.id,
          type: t.type,
          amountPaise: t.amountPaise,
          amountInr: formatPaiseAsInr(t.amountPaise),
          promotionId: t.promotionId,
          createdAt: t.createdAt,
        })),
      },
    }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to fetch wallet" }
  }
})

registerToolHandler("service:asset-promotion/create", async (tenantId, args) => {
  try {
    const {
      getAudienceSizes, getTargetedAudienceSize, getLookalikeAudience,
      sendAssetPromotion, isTenantTrusted, isTenantSuspended,
    } = await import("../asset-promotion-service")
    const { calculatePromoCost, formatPaiseAsInr } = await import("../asset-promotion-pricing")
    const { autoScanPromotion, describeScanFailure } = await import("../asset-promotion-moderation")
    const { getWalletBalance, debitWalletForPromo } = await import("../asset-promotion-wallet")
    const { getPlanConfig } = await import("../api-helpers")

    // 0. Suspended check
    const isTargeted = args.audienceType === "targeted"
    const isPaidAudience = isTargeted || args.audienceType === "lookalike" || args.audienceType === "ab_test"
    if (isPaidAudience && await isTenantSuspended(tenantId)) {
      return { success: false, data: null, error: "Your account is suspended from creating paid promotions." }
    }

    // 1. Storefront check
    const storefront = await db.assetStorefront.findUnique({
      where: { tenantId },
      select: { id: true, slug: true, isPublished: true, name: true },
    })
    if (!storefront || !storefront.isPublished) {
      return { success: false, data: null, error: "Publish your ASSET storefront first" }
    }

    // 2. Audience size
    let audienceSize: number
    if (isTargeted) {
      audienceSize = await getTargetedAudienceSize(tenantId, args.audienceCriteria || {})
    } else if (args.audienceType === "lookalike") {
      if (!args.lookalikeId) return { success: false, data: null, error: "lookalikeId is required for audienceType='lookalike'" }
      const ids = await getLookalikeAudience(tenantId, args.lookalikeId)
      if (!ids) return { success: false, data: null, error: "Lookalike audience not found" }
      audienceSize = ids.length
    } else if (args.audienceType === "ab_test") {
      audienceSize = await getTargetedAudienceSize(tenantId, args.audienceCriteria || {})
    } else {
      const sizes = await getAudienceSizes(tenantId)
      audienceSize = args.audienceType === "followers" ? sizes.followers : args.audienceType === "past_inquirers" ? sizes.pastInquirers : sizes.combined
    }
    if (audienceSize === 0) {
      return { success: false, data: null, error: `No consumers in your "${args.audienceType}" audience yet.` }
    }

    // 3. Cost + limits
    let costPaise = 0
    if (isPaidAudience) {
      const cost = calculatePromoCost(audienceSize)
      costPaise = cost.totalPaise
      const walletBalance = await getWalletBalance(tenantId)
      if (walletBalance < costPaise) {
        return { success: false, data: null, error: `Insufficient wallet balance. Have ${formatPaiseAsInr(walletBalance)}; need ${formatPaiseAsInr(costPaise)}.` }
      }
    } else {
      const { getMonthlySendUsage } = await import("../asset-promotion-service")
      const used = await getMonthlySendUsage(tenantId)
      const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { planTier: true } })
      const limit = getPlanConfig(tenant?.planTier || "growth").assetPromoSendLimit
      if (used + audienceSize > limit) {
        return { success: false, data: null, error: `Monthly send limit exceeded (${used}/${limit}).` }
      }
    }

    // 4. ctaUrl
    const ctaUrl = buildCtaUrl(args.ctaType || "visit_storefront", storefront.slug, tenantId)

    // 5. Auto-scan
    const scanResult = autoScanPromotion({
      title: args.title, body: args.body, ctaUrl, ctaType: args.ctaType || "visit_storefront",
      imageUrl: args.imageUrl || null,
      audienceType: isPaidAudience ? "targeted" : args.audienceType,
    })
    if (!scanResult.passed) {
      return { success: false, data: null, error: `Promotion rejected by content review: ${describeScanFailure(scanResult)}` }
    }

    // 6. Status
    const trusted = await isTenantTrusted(tenantId)
    let status: "draft" | "approved" | "pending_review" = "approved"
    let reviewStatus: "auto_approved" | "pending_human" = "auto_approved"
    const scheduledDate = args.scheduledAt ? new Date(args.scheduledAt) : null
    const isScheduledNow = !scheduledDate || scheduledDate.getTime() <= Date.now()
    if (isPaidAudience && (!trusted || audienceSize >= 10000)) {
      status = "pending_review"
      reviewStatus = "pending_human"
    }

    // 7. Create the promotion row
    const promotion = await db.assetPromotion.create({
      data: {
        tenantId,
        storefrontId: storefront.id,
        objective: args.objective || "footfall",
        audienceType: args.audienceType,
        audienceSize,
        title: args.title,
        body: args.body,
        imageUrl: args.imageUrl || null,
        ctaType: args.ctaType || "visit_storefront",
        ctaUrl,
        status,
        reviewStatus,
        isTrustedTenant: trusted,
        costPaise,
        scheduledAt: scheduledDate,
        audienceCriteria: isPaidAudience ? JSON.stringify(args.audienceCriteria || {}) : null,
        isRecurring: args.isRecurring || false,
        recurrenceRule: args.recurrenceRule || null,
        personalizationFields: args.personalizationFields ? JSON.stringify(args.personalizationFields) : null,
      },
    })

    // 8. Debit wallet for paid
    if (isPaidAudience && costPaise > 0) {
      try {
        await debitWalletForPromo(tenantId, costPaise, promotion.id)
      } catch (err: any) {
        await db.assetPromotion.update({
          where: { id: promotion.id },
          data: { status: "cancelled", reviewReason: `Wallet debit failed: ${err?.message}` },
        })
        return { success: false, data: null, error: `Failed to charge wallet: ${err?.message}` }
      }
    }

    // 9. Send immediately if approved + scheduled-now
    let sendResult: any = null
    if (status === "approved" && isScheduledNow) {
      try {
        sendResult = await sendAssetPromotion(promotion.id)
      } catch (err: any) {
        sendResult = { error: err?.message || "Send failed" }
      }
    }

    const finalPromotion = await db.assetPromotion.findUnique({ where: { id: promotion.id }, select: { status: true } })
    return {
      success: true,
      data: {
        promotion: {
          id: promotion.id,
          status: finalPromotion?.status || promotion.status,
          reviewStatus: promotion.reviewStatus,
          audienceType: promotion.audienceType,
          audienceSize: promotion.audienceSize,
          costPaise: promotion.costPaise,
          costInr: formatPaiseAsInr(promotion.costPaise),
          scheduledAt: promotion.scheduledAt,
          createdAt: promotion.createdAt,
          url: `${process.env.NEXT_PUBLIC_ASSET_APP_URL || "https://asset.mindstack.ai"}/asset/${storefront.slug}?promo=${promotion.id}`,
        },
        sendResult,
      },
    }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to create promotion" }
  }
})

registerToolHandler("service:asset-promotion/send", async (tenantId, args) => {
  try {
    const { sendAssetPromotion } = await import("../asset-promotion-service")
    // Verify the promotion belongs to this tenant
    const promo = await db.assetPromotion.findFirst({ where: { id: args.promotionId, tenantId } })
    if (!promo) return { success: false, data: null, error: "Promotion not found" }
    if (promo.status === "sent") return { success: false, data: null, error: "Promotion already sent" }
    if (promo.status === "cancelled") return { success: false, data: null, error: "Promotion is cancelled" }
    // Flip to approved + send
    await db.assetPromotion.update({ where: { id: args.promotionId }, data: { status: "approved" } })
    const sendResult = await sendAssetPromotion(args.promotionId)
    return { success: true, data: { promotionId: args.promotionId, sendResult } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to send promotion" }
  }
})

registerToolHandler("service:asset-promotion/cancel", async (tenantId, args) => {
  try {
    const promo = await db.assetPromotion.findFirst({ where: { id: args.promotionId, tenantId } })
    if (!promo) return { success: false, data: null, error: "Promotion not found" }
    if (promo.status === "sent") return { success: false, data: null, error: "Cannot cancel a sent promotion" }
    await db.assetPromotion.update({ where: { id: args.promotionId }, data: { status: "cancelled" } })
    return { success: true, data: { promotionId: args.promotionId, status: "cancelled" } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to cancel promotion" }
  }
})

registerToolHandler("service:asset-promotion/topup_wallet", async (tenantId, args) => {
  try {
    const { getOrCreateWallet } = await import("../asset-promotion-wallet")
    const { MIN_TOPUP_PAISE, MAX_TOPUP_PAISE } = await import("../asset-promotion-pricing")
    const amountPaise = Number(args.amountPaise)
    if (!amountPaise || amountPaise < MIN_TOPUP_PAISE) {
      return { success: false, data: null, error: `Minimum topup is ₹${MIN_TOPUP_PAISE / 100}` }
    }
    if (amountPaise > MAX_TOPUP_PAISE) {
      return { success: false, data: null, error: `Maximum topup is ₹${MAX_TOPUP_PAISE / 100}` }
    }
    const wallet = await getOrCreateWallet(tenantId)
    // Create a purchase row (the Razorpay order is normally created by the HTTP route;
    // for the Copilot we return the purchase ID so the user can complete payment via the UI)
    const purchase = await db.assetPromotionPurchase.create({
      data: {
        walletId: wallet.id,
        tenantId,
        amountPaise,
        status: "pending",
      },
    })
    return {
      success: true,
      data: {
        purchaseId: purchase.id,
        amountPaise,
        walletId: wallet.id,
        message: "Wallet topup initiated. Complete the payment via the Asset Promote tab → Wallet.",
      },
    }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to initiate topup" }
  }
})

// Helper: build the deep-link ctaUrl
function buildCtaUrl(ctaType: string, storefrontSlug: string, tenantId: string): string {
  const baseAssetUrl = process.env.NEXT_PUBLIC_ASSET_APP_URL || `https://${process.env.NEXT_PUBLIC_APP_DOMAIN || "asset.mindstack.ai"}`
  const storefrontUrl = `${baseAssetUrl}/asset/${storefrontSlug}`
  if (ctaType === "visit_storefront" || ctaType === "view_offer") return storefrontUrl
  // For order_whatsapp / call_now we need the tenant's whatsappNumber
  // — fetch it lazily (this helper is sync; the route does it inline).
  return storefrontUrl
}

// ═══════════════════════════════════════════════════════════════════════════
// BROADCASTS + CAMPAIGNS (5 tools)
// ═══════════════════════════════════════════════════════════════════════════

registerToolHandler("service:broadcast/create", async (tenantId, args) => {
  try {
    const { createBroadcastV2 } = await import("../broadcast-service-v2")
    const result = await createBroadcastV2(tenantId, {
      name: args.name,
      message: args.message,
      audienceType: args.audienceType || "all",
      audienceFilter: args.audienceFilter,
      scheduledAt: args.scheduledAt,
      isRecurring: args.isRecurring,
      recurringPattern: args.recurringPattern,
      personalized: args.personalized,
      connectedChannelId: args.connectedChannelId,
    })
    return { success: true, data: result }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to create broadcast" }
  }
})

registerToolHandler("service:broadcast/send", async (tenantId, args) => {
  try {
    const { executeBroadcast } = await import("../broadcast-service")
    const result = await executeBroadcast(tenantId, args.broadcastId)
    return { success: true, data: result }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to send broadcast" }
  }
})

registerToolHandler("service:campaign/create", async (tenantId, args) => {
  try {
    const { createCampaignSequence } = await import("../campaign-engine")
    const result = await createCampaignSequence(tenantId, {
      name: args.name,
      description: args.description,
      steps: args.steps,
      status: args.status || "draft",
    })
    return { success: true, data: result }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to create campaign" }
  }
})

registerToolHandler("service:campaign/enroll", async (tenantId, args) => {
  try {
    const { enrollCustomer } = await import("../campaign-engine")
    const result = await enrollCustomer(tenantId, args.campaignId, {
      customerId: args.customerId,
      customerPhone: args.customerPhone,
      customerName: args.customerName,
    })
    return { success: true, data: result }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to enroll customer" }
  }
})

registerToolHandler("service:campaign/pause", async (tenantId, args) => {
  try {
    const { updateCampaignSequence } = await import("../campaign-engine")
    const result = await updateCampaignSequence(tenantId, args.campaignId, { status: "paused" })
    return { success: true, data: result }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to pause campaign" }
  }
})

// ═══════════════════════════════════════════════════════════════════════════
// INBOX + TICKETS (4 tools)
// ═══════════════════════════════════════════════════════════════════════════

registerToolHandler("service:inbox/reply", async (tenantId, args, ctx) => {
  try {
    const { sendReply } = await import("../inbox-service")
    // The inbox sendReply expects a ctx-like object; we synthesize a minimal one
    const result = await sendReply(
      { tenantId, user: ctx?.userId ? { id: ctx.userId, role: ctx.userRole } : { id: "copilot", role: "owner" } } as any,
      args.conversationId,
      args.content,
      { mediaUrl: args.mediaUrl }
    )
    return { success: true, data: result }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to send reply" }
  }
})

registerToolHandler("service:ticket/create", async (tenantId, args, ctx) => {
  try {
    const { createTicket } = await import("../ticket-service")
    const ticket = await createTicket(tenantId, {
      title: args.title,
      description: args.description,
      conversationId: args.conversationId,
      priority: args.priority || "medium",
      sourceType: "ai_agent",
      customFields: args.customFields,
      tags: args.tags,
    } as any)
    return { success: true, data: { ticket } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to create ticket" }
  }
})

registerToolHandler("service:ticket/assign", async (tenantId, args, ctx) => {
  try {
    const { assignTicket } = await import("../ticket-service")
    const ticket = await assignTicket(tenantId, args.ticketId, args.assigneeId, ctx?.userId || "copilot", "Copilot")
    return { success: true, data: { ticket } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to assign ticket" }
  }
})

registerToolHandler("service:ticket/close", async (tenantId, args, ctx) => {
  try {
    const { closeTicket } = await import("../ticket-service")
    const ticket = await closeTicket(tenantId, args.ticketId, ctx?.userId || "copilot", "Copilot")
    return { success: true, data: { ticket } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to close ticket" }
  }
})

// ═══════════════════════════════════════════════════════════════════════════
// SALON (7 tools) — previously zero tools
// ═══════════════════════════════════════════════════════════════════════════

registerToolHandler("service:salon/list_services", async (tenantId, args) => {
  try {
    const where: any = { tenantId, isAvailable: true }
    if (args?.category) where.category = args.category
    if (args?.forGender) where.forGender = args.forGender
    const services = await db.salonService.findMany({
      where,
      select: { id: true, name: true, category: true, duration: true, price: true, forGender: true, isAvailable: true },
      take: 50,
    })
    return { success: true, data: { services, total: services.length } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to list salon services" }
  }
})

registerToolHandler("service:salon/list_stylists", async (tenantId) => {
  try {
    const stylists = await db.salonStylist.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, name: true, specialisations: true, rating: true, isActive: true },
      take: 50,
    })
    return { success: true, data: { stylists, total: stylists.length } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to list stylists" }
  }
})

registerToolHandler("service:salon/check_availability", async (tenantId, args) => {
  try {
    const { getAvailability } = await import("../salon-scheduling")
    // The getAvailability function expects a Date object; accept either a
    // string ("2026-10-15") or a Date from the planner.
    const date = typeof args.date === "string" ? new Date(args.date) : args.date
    const slots = await getAvailability(tenantId, date, args.serviceId, args.stylistId)
    return { success: true, data: { slots, count: slots.length } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to check availability" }
  }
})

registerToolHandler("service:salon/book_appointment", async (tenantId, args) => {
  try {
    const { bookAppointment } = await import("../salon-scheduling")
    const result = await bookAppointment({
      tenantId,
      customerName: args.customerName,
      customerPhone: args.customerPhone,
      serviceId: args.serviceId,
      scheduledAt: args.scheduledAt,
      stylistId: args.stylistId,
      notes: args.notes,
      source: args.source || "ai",
    } as any)
    if (!result.success) {
      return { success: false, data: null, error: result.error || "Booking failed", conflicts: result.conflicts }
    }
    return { success: true, data: { appointment: result.appointment } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to book appointment" }
  }
})

registerToolHandler("service:salon/cancel_appointment", async (tenantId, args) => {
  try {
    const { cancelAppointment } = await import("../salon-scheduling")
    const result = await cancelAppointment(tenantId, args.appointmentId, args.reason)
    if (!result.success) {
      return { success: false, data: null, error: result.error || "Cancel failed" }
    }
    return { success: true, data: { appointment: result.data } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to cancel appointment" }
  }
})

registerToolHandler("service:salon/add_to_waitlist", async (tenantId, args) => {
  try {
    const { addToWaitlist } = await import("../salon-waitlist")
    const result = await addToWaitlist({
      tenantId,
      customerName: args.customerName,
      customerPhone: args.customerPhone,
      serviceId: args.serviceId,
      preferredDate: args.preferredDate,
      preferredTimeWindow: args.preferredTimeWindow,
      stylistId: args.stylistId,
    } as any)
    if (!result.success) {
      return { success: false, data: null, error: result.error || "Waitlist add failed" }
    }
    return { success: true, data: { waitlistEntry: result.data } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to add to waitlist" }
  }
})

registerToolHandler("service:salon/list_memberships", async (tenantId) => {
  try {
    const memberships = await db.salonMembership.findMany({
      where: { tenantId, status: "active" },
      select: { id: true, memberName: true, planName: true, status: true, startDate: true, endDate: true },
      take: 50,
    })
    return { success: true, data: { memberships, total: memberships.length } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to list memberships" }
  }
})

// ═══════════════════════════════════════════════════════════════════════════
// R1 Receptionist — Phase 2: Coaching-ERP tool handler bridge (audit gap #1)
// ═══════════════════════════════════════════════════════════════════════════
// These 3 slugs are declared in R1's config (src/lib/ai-employee/configs.ts):
//   - coaching.admit_student        → service:coaching-erp/admission-service.enrollAdmission
//   - coaching.send_otp_whatsapp    → service:coaching-erp/parent-otp-service.sendOtp
//   - coaching.verify_otp_whatsapp  → service:coaching-erp/parent-otp-service.verifyOtp
//
// But their `service:coaching-erp/*` handlerRefs were NOT registered in
// tool-handlers.ts, so the Copilot planner's executor returned a
// "No handler wired" stub. Phase 2 fixes this by registering the handlers
// here. They're for the AI Employee proactive tick (the Copilot planner
// invokes them). The WhatsApp chatbot's coaching admission flow uses
// handleCoachingAdmission (in r1-receptionist/coaching-admission-rule.ts) —
// NOT the Copilot planner.

registerToolHandler("service:coaching-erp/admission-service.enrollAdmission", async (tenantId, args) => {
  try {
    const { enrollAdmission } = await import("../coaching-erp/admission-service")
    const result = await enrollAdmission(tenantId, args.admissionId)
    return { success: true, data: result }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to enroll admission" }
  }
})

registerToolHandler("service:coaching-erp/parent-otp-service.sendOtp", async (tenantId, args) => {
  try {
    const { sendOtp } = await import("../coaching-erp/parent-otp-service")
    const result = await sendOtp(tenantId, args.parentPhone, args.options)
    return { success: true, data: result }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to send OTP" }
  }
})

registerToolHandler("service:coaching-erp/parent-otp-service.verifyOtp", async (tenantId, args) => {
  try {
    const { verifyOtp } = await import("../coaching-erp/parent-otp-service")
    const result = await verifyOtp(tenantId, args.parentPhone, args.otpCode)
    return { success: true, data: result }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to verify OTP" }
  }
})

// ═══════════════════════════════════════════════════════════════════════════
// R1 Receptionist — Phase 4: salon.list_upcoming_appointments (audit gap #5)
// ═══════════════════════════════════════════════════════════════════════════
// Returns upcoming appointments in the next N hours with their no-show risk
// scores. Used by R1 Receptionist's proactive tick to identify high-risk
// appointments that need extra reminders.

registerToolHandler("service:salon/list_upcoming_appointments", async (tenantId, args) => {
  const hours = args.hours || 48
  const since = new Date(Date.now() - 60 * 60 * 1000) // include in-progress appointments
  const until = new Date(Date.now() + hours * 60 * 60 * 1000)

  const appointments = await db.salonAppointment.findMany({
    where: {
      tenantId,
      scheduledAt: { gte: since, lte: until },
      status: { in: ["booked", "confirmed"] },
    },
    orderBy: { scheduledAt: "asc" },
    take: 50,
    select: {
      id: true,
      identifier: true,
      customerName: true,
      customerPhone: true,
      serviceId: true,
      scheduledAt: true,
      duration: true,
      status: true,
      reminder1Sent: true,
      reminder2Sent: true,
    },
  })

  // Enrich with no-show risk scores (if the predictive service is available)
  let enriched = appointments as any[]
  try {
    const { scoreNoShowRisk } = await import("../ai-employee-predictive")
    enriched = await Promise.all(
      appointments.map(async (a) => {
        try {
          const riskResult = await scoreNoShowRisk(tenantId, a.id)
          return { ...a, noShowRisk: riskResult.success ? (riskResult.data as any)?.riskScore : null }
        } catch {
          return { ...a, noShowRisk: null }
        }
      }),
    )
  } catch (e) {
    console.warn("scoreNoShowRisk unavailable:", e)
  }

  return {
    success: true,
    data: { appointments: enriched, count: enriched.length, hours },
  }
})

// ═══════════════════════════════════════════════════════════════════════════
// MSME (10 tools) — previously zero tools
// ═══════════════════════════════════════════════════════════════════════════

registerToolHandler("service:msme/create_product", async (tenantId, args) => {
  try {
    const { createProduct } = await import("../msme-erp/product-service")
    const result = await createProduct(tenantId, args)
    return { success: true, data: { product: result } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to create product" }
  }
})

registerToolHandler("service:msme/list_products", async (tenantId, args) => {
  try {
    const { getProducts } = await import("../msme-erp/product-service")
    // getProducts expects { page, pageSize, ... } — default to page 1, pageSize 24
    const result = await getProducts(tenantId, {
      page: args?.page || 1,
      pageSize: args?.pageSize || 24,
      ...(args?.categoryId ? { categoryId: args.categoryId } : {}),
      ...(args?.search ? { search: args.search } : {}),
    })
    return { success: true, data: result }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to list products" }
  }
})

registerToolHandler("service:msme/create_work_order", async (tenantId, args) => {
  try {
    const { createWorkOrder } = await import("../msme-erp/bom-service")
    const result = await createWorkOrder(tenantId, args)
    return { success: true, data: { workOrder: result } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to create work order" }
  }
})

registerToolHandler("service:msme/close_work_order", async (tenantId, args) => {
  try {
    const { closeWorkOrder } = await import("../msme-erp/bom-service")
    const result = await closeWorkOrder(tenantId, args.workOrderId)
    return { success: true, data: { workOrder: result } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to close work order" }
  }
})

registerToolHandler("service:msme/create_project", async (tenantId, args) => {
  try {
    const { createProject } = await import("../msme-erp/project-service")
    const result = await createProject(tenantId, args)
    return { success: true, data: { project: result } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to create project" }
  }
})

registerToolHandler("service:msme/create_service_request", async (tenantId, args) => {
  try {
    const { createServiceRequest } = await import("../msme-erp/service-request-service")
    const result = await createServiceRequest(tenantId, args)
    return { success: true, data: { request: result } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to create service request" }
  }
})

registerToolHandler("service:msme/list_branches", async (tenantId, args) => {
  try {
    const { getBranches } = await import("../msme-erp/branch-service")
    const result = await getBranches(tenantId, args?.branchType)
    return { success: true, data: { branches: result } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to list branches" }
  }
})

registerToolHandler("service:msme/create_invoice", async (tenantId, args) => {
  try {
    const { createInvoice } = await import("../invoice-engine")
    const result = await createInvoice(tenantId, args)
    if (!result.success) {
      return { success: false, data: null, error: result.error || "Failed to create invoice" }
    }
    return { success: true, data: result.data }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to create invoice" }
  }
})

registerToolHandler("service:msme/tds_challan_create", async (tenantId, args) => {
  try {
    const { deductTds } = await import("../msme-erp/tds-service")
    const result = await deductTds(tenantId, args)
    return { success: true, data: { challan: result } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to deduct TDS" }
  }
})

registerToolHandler("service:msme/mudra_apply", async (tenantId, args) => {
  try {
    const { createMudraApplication } = await import("../msme-erp/mudra-application-service")
    const result = await createMudraApplication(tenantId, args)
    return { success: true, data: { application: result } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to apply for MUDRA" }
  }
})

// ═══════════════════════════════════════════════════════════════════════════
// COACHING (5 tools) — previously zero tools, zero models, zero prompt
// ═══════════════════════════════════════════════════════════════════════════

registerToolHandler("service:coaching/create_batch", async (tenantId, args) => {
  try {
    const batch = await db.coachingBatch.create({
      data: {
        tenantId,
        name: args.name,
        course: args.course,
        startDate: new Date(args.startDate),
        endDate: args.endDate ? new Date(args.endDate) : null,
        timing: args.timing,
        maxStudents: args.maxStudents || 30,
        teacherName: args.teacherName || null,
        status: args.status || "active",
      },
      include: { _count: { select: { students: true } } },
    })
    return { success: true, data: { batch } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to create batch" }
  }
})

registerToolHandler("service:coaching/enroll_student", async (tenantId, args) => {
  try {
    // Capacity check
    if (args.batchId) {
      const batch = await db.coachingBatch.findFirst({ where: { id: args.batchId, tenantId } })
      if (!batch) return { success: false, data: null, error: "Batch not found" }
      const enrolled = await db.coachingStudent.count({ where: { batchId: args.batchId, tenantId, status: "active" } })
      if (batch.maxStudents && enrolled >= batch.maxStudents) {
        return { success: false, data: null, error: `Batch is at full capacity (${batch.maxStudents})` }
      }
    }
    const student = await db.coachingStudent.create({
      data: {
        tenantId,
        name: args.name,
        phone: args.phone,
        email: args.email || null,
        parentName: args.parentName || null,
        parentPhone: args.parentPhone || null,
        address: args.address || null,
        courseName: args.courseName || null,
        batchId: args.batchId || null,
        status: args.status || "active",
        totalFees: args.totalFees || 0,
        feesPaid: args.feesPaid || 0,
        notes: args.notes || null,
      },
      include: {
        batch: { select: { id: true, name: true, course: true, timing: true, teacherName: true } },
        _count: { select: { fees: true } },
      },
    })
    return { success: true, data: { student } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to enroll student" }
  }
})

registerToolHandler("service:coaching/record_fee", async (tenantId, args) => {
  try {
    const student = await db.coachingStudent.findFirst({ where: { id: args.studentId, tenantId } })
    if (!student) return { success: false, data: null, error: "Student not found" }
    const status = args.status || "paid"
    const fee = await db.coachingFeeRecord.create({
      data: {
        tenantId,
        studentId: args.studentId,
        amount: args.amount,
        paymentDate: args.paymentDate ? new Date(args.paymentDate) : new Date(),
        paymentMode: args.paymentMode || "upi",
        installmentNumber: args.installmentNumber || 1,
        status,
        dueDate: args.dueDate ? new Date(args.dueDate) : null,
        notes: args.notes || null,
      },
      include: {
        student: {
          select: { id: true, name: true, phone: true, courseName: true, totalFees: true, feesPaid: true, status: true },
        },
      },
    })
    // If paid, increment the student's feesPaid
    if (status === "paid") {
      await db.coachingStudent.update({
        where: { id: args.studentId },
        data: { feesPaid: { increment: args.amount } },
      })
    }
    return { success: true, data: { fee } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to record fee" }
  }
})

registerToolHandler("service:coaching/list_batches", async (tenantId, args) => {
  try {
    const where: any = { tenantId }
    if (args?.status) where.status = args.status
    if (args?.course) where.course = args.course
    const batches = await db.coachingBatch.findMany({
      where,
      orderBy: { createdAt: "asc" },
      include: { _count: { select: { students: true } } },
      take: 50,
    })
    return { success: true, data: { batches, total: batches.length } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to list batches" }
  }
})

registerToolHandler("service:coaching/dashboard", async (tenantId) => {
  try {
    const [totalStudents, activeStudents, totalBatches, activeBatches, feesAgg] = await Promise.all([
      db.coachingStudent.count({ where: { tenantId } }),
      db.coachingStudent.count({ where: { tenantId, status: "active" } }),
      db.coachingBatch.count({ where: { tenantId } }),
      db.coachingBatch.count({ where: { tenantId, status: "active" } }),
      db.coachingFeeRecord.aggregate({
        where: { tenantId, status: "paid" },
        _sum: { amount: true },
      }),
    ])
    return {
      success: true,
      data: {
        summary: {
          totalStudents,
          activeStudents,
          totalBatches,
          activeBatches,
          totalCollected: feesAgg._sum.amount || 0,
        },
      },
    }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to load dashboard" }
  }
})

// ═══════════════════════════════════════════════════════════════════════════
// AGENCY (2 tools) — previously zero tools
// ═══════════════════════════════════════════════════════════════════════════

registerToolHandler("service:agency/list_clients", async (tenantId, args) => {
  try {
    const where: any = { tenantId }
    if (args?.status) where.status = args.status
    if (args?.clientType) where.clientType = args.clientType
    const clients = await db.agencyClient.findMany({
      where,
      orderBy: { createdAt: "desc" },
      select: { id: true, clientName: true, clientType: true, contactName: true, contactEmail: true, contactPhone: true, planTier: true, monthlyFee: true, status: true, startDate: true },
      take: 50,
    })
    return { success: true, data: { clients, total: clients.length } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to list agency clients" }
  }
})

registerToolHandler("service:agency/create_client", async (tenantId, args) => {
  try {
    const client = await db.agencyClient.create({
      data: {
        tenantId,
        clientName: args.clientName,
        clientType: args.clientType,
        contactName: args.contactName,
        contactEmail: args.contactEmail,
        contactPhone: args.contactPhone,
        planTier: args.planTier || "growth",
        monthlyFee: args.monthlyFee,
        costPrice: args.costPrice || 0,
        margin: (args.monthlyFee || 0) - (args.costPrice || 0),
        status: args.status || "active",
        notes: args.notes || null,
      },
    })
    return { success: true, data: { client } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to create agency client" }
  }
})

// ═══════════════════════════════════════════════════════════════════════════
// TRAVEL (3 tools) — Phase E7 gap-fix #4: previously zero tools
// ═══════════════════════════════════════════════════════════════════════════

registerToolHandler("service:travel/create_itinerary", async (tenantId, args) => {
  try {
    const itinerary = await db.travelItinerary.create({
      data: {
        tenantId,
        title: args.title,
        destination: args.destination,
        duration: args.duration || "3N/4D",
        description: args.description || null,
        inclusions: args.inclusions ? JSON.stringify(args.inclusions) : null,
        exclusions: args.exclusions ? JSON.stringify(args.exclusions) : null,
        pricePerPerson: args.pricePerPerson,
        priceChild: args.priceChild || null,
        startDate: args.startDate ? new Date(args.startDate) : null,
        endDate: args.endDate ? new Date(args.endDate) : null,
        maxGroupSize: args.maxGroupSize || null,
        imageUrl: args.imageUrl || null,
        status: args.status || "active",
      },
    })
    return { success: true, data: { itinerary } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to create itinerary" }
  }
})

registerToolHandler("service:travel/create_booking", async (tenantId, args) => {
  try {
    // Generate a booking reference
    const bookingRef = `TRV-${Date.now().toString().slice(-8)}`
    const booking = await db.travelBooking.create({
      data: {
        tenantId,
        customerId: args.customerId || null,
        itineraryId: args.itineraryId || null,
        customerName: args.customerName,
        customerPhone: args.customerPhone,
        customerEmail: args.customerEmail || null,
        packageName: args.packageName || args.destination || "Travel Package",
        destination: args.destination,
        travelDate: new Date(args.travelDate),
        returnDate: args.returnDate ? new Date(args.returnDate) : null,
        numAdults: args.numAdults || 1,
        numChildren: args.numChildren || 0,
        totalAmount: args.totalAmount,
        paidAmount: args.paidAmount || 0,
        status: args.status || "pending",
        paymentStatus: args.paymentStatus || "pending",
        bookingRef,
        notes: args.notes || null,
      },
    })
    // Increment customer's booking count if linked
    if (args.customerId) {
      await db.travelCustomer.update({
        where: { id: args.customerId },
        data: { totalBookings: { increment: 1 }, lifetimeValue: { increment: args.totalAmount } },
      }).catch(() => {})
    }
    return { success: true, data: { booking, bookingRef } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to create booking" }
  }
})

registerToolHandler("service:travel/list_customers", async (tenantId, args) => {
  try {
    const where: any = { tenantId }
    if (args?.search) {
      where.OR = [
        { name: { contains: args.search } },
        { phone: { contains: args.search } },
        { email: { contains: args.search } },
      ]
    }
    const customers = await db.travelCustomer.findMany({
      where,
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, phone: true, email: true, totalBookings: true, lifetimeValue: true, createdAt: true },
      take: 50,
    })
    return { success: true, data: { customers, total: customers.length } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to list travel customers" }
  }
})

// ═══════════════════════════════════════════════════════════════════════════
// CROSS-VERTICAL (6 tools) — invoice, customer, report
// ═══════════════════════════════════════════════════════════════════════════

registerToolHandler("service:invoice/create", async (tenantId, args) => {
  try {
    const { createInvoice } = await import("../invoice-engine")
    const result = await createInvoice(tenantId, args)
    if (!result.success) {
      return { success: false, data: null, error: result.error || "Failed to create invoice" }
    }
    return { success: true, data: result.data }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to create invoice" }
  }
})

registerToolHandler("service:invoice/list", async (tenantId, args) => {
  try {
    const where: any = { tenantId }
    if (args?.status) where.status = args.status
    if (args?.customerId) where.customerId = args.customerId
    const invoices = await db.universalInvoice.findMany({
      where,
      orderBy: { createdAt: "desc" },
      select: { id: true, invoiceNumber: true, customerName: true, grandTotal: true, status: true, paymentStatus: true, createdAt: true },
      take: 50,
    })
    return { success: true, data: { invoices, total: invoices.length } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to list invoices" }
  }
})

registerToolHandler("service:invoice/send", async (tenantId, args) => {
  try {
    // For Phase E3, "send" means mark as finalized (the actual WhatsApp/email send
    // is handled by the dashboard). Return the invoice URL for sharing.
    const invoice = await db.universalInvoice.findFirst({ where: { id: args.invoiceId, tenantId } })
    if (!invoice) return { success: false, data: null, error: "Invoice not found" }
    await db.universalInvoice.update({ where: { id: args.invoiceId }, data: { status: "finalized" } })
    return {
      success: true,
      data: {
        invoiceId: args.invoiceId,
        invoiceNumber: invoice.invoiceNumber,
        status: "finalized",
        shareUrl: `${process.env.NEXT_PUBLIC_APP_DOMAIN || "https://mindstack.ai"}/invoice/${args.invoiceId}`,
      },
    }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to send invoice" }
  }
})

registerToolHandler("service:customer/create", async (tenantId, args) => {
  try {
    // Dedupe by phone
    if (args.phone) {
      const existing = await db.customer.findFirst({ where: { tenantId, phone: args.phone } })
      if (existing) return { success: false, data: null, error: `Customer with phone ${args.phone} already exists` }
    }
    const customer = await db.customer.create({
      data: {
        tenantId,
        name: args.name,
        phone: args.phone,
        email: args.email,
        address: args.address,
        city: args.city,
        preferredLanguage: args.preferredLanguage,
        preferredChannel: args.preferredChannel || "whatsapp",
        tags: args.tags,
        isOptedIn: args.isOptedIn !== false,
      },
    })
    return { success: true, data: { customer } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to create customer" }
  }
})

registerToolHandler("service:customer/list", async (tenantId, args) => {
  try {
    const where: any = { tenantId }
    if (args?.segment) where.segment = args.segment
    const customers = await db.customer.findMany({
      where,
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, phone: true, email: true, city: true, segment: true, lifetimeValue: true, totalOrders: true, lastVisitAt: true, createdAt: true },
      take: 50,
    })
    return { success: true, data: { customers, total: customers.length } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to list customers" }
  }
})

registerToolHandler("service:customer/update", async (tenantId, args) => {
  try {
    const customer = await db.customer.findFirst({ where: { id: args.customerId, tenantId } })
    if (!customer) return { success: false, data: null, error: "Customer not found" }
    const { customerId, ...updates } = args
    const updated = await db.customer.update({ where: { id: args.customerId }, data: updates })
    return { success: true, data: { customer: updated } }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to update customer" }
  }
})

registerToolHandler("service:report/generate", async (tenantId, args) => {
  try {
    // Generate a basic business report — total revenue, top products, top customers
    const [invoices, customers, products] = await Promise.all([
      db.universalInvoice.findMany({
        where: { tenantId, status: "finalized" },
        select: { grandTotal: true, createdAt: true },
        take: 200,
      }),
      db.customer.count({ where: { tenantId } }),
      db.inventoryItem.count({ where: { tenantId, isActive: true } }),
    ])
    const totalRevenue = invoices.reduce((sum, inv) => sum + (inv.grandTotal || 0), 0)
    return {
      success: true,
      data: {
        period: args?.period || "all-time",
        totalRevenue,
        invoiceCount: invoices.length,
        customerCount: customers,
        productCount: products,
        generatedAt: new Date().toISOString(),
      },
    }
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Failed to generate report" }
  }
})

// ═══════════════════════════════════════════════════════════════════════════
// FRONTEND NAVIGATE (Phase E4)
// ═══════════════════════════════════════════════════════════════════════════

registerToolHandler("frontend:navigate", async (tenantId, args) => {
  try {
    // Emit a Socket.IO event to the copilot-realtime mini-service so the
    // frontend subscriber can switch the dashboard tab.
    // For Phase E4, we POST to the copilot-realtime mini-service's /publish
    // endpoint which broadcasts to the tenant's room.
    const { publishCopilotEvent } = await import("./copilot-realtime-client")
    await publishCopilotEvent(tenantId, "copilot:navigate", {
      tab: args.tab,
      subTab: args.subTab,
      prefill: args.prefill,
    })
    return {
      success: true,
      data: { navigated: true, tab: args.tab, subTab: args.subTab },
    }
  } catch (err: any) {
    // If the realtime service is down, return success anyway — the tool call
    // itself succeeded (we just couldn't notify the frontend). The user can
    // still navigate manually.
    console.warn("[copilot/frontend:navigate] realtime publish failed:", err?.message)
    return {
      success: true,
      data: { navigated: false, tab: args.tab, subTab: args.subTab, note: "Frontend notification skipped (realtime service unavailable). Navigate manually." },
    }
  }
})

// ═══════════════════════════════════════════════════════════════════════════
// BROWSER USE (Phase E6) — Computer-use fallback: Playwright-driven headless
// browser. Use this as a LAST RESORT when no API tool exists for the requested
// feature. The mini-service is at port 3007 (port 3004 is used by
// delivery-realtime — see mini-services/copilot-browser/index.ts for the
// deviation note). Actions: screenshot, click, type, navigate.
// ═══════════════════════════════════════════════════════════════════════════

registerToolHandler("service:browser/use", async (_tenantId, args) => {
  try {
    // POST to the copilot-browser mini-service. Use a short timeout — if the
    // service is down or Playwright isn't installed, we want to fail fast so
    // the agent loop can fall back to ask_user.
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 5000)
    const response = await fetch("http://127.0.0.1:3007/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: args.action,
        selector: args.selector,
        text: args.text,
        url: args.url,
      }),
      signal: controller.signal,
    })
    clearTimeout(timeout)
    if (!response.ok) {
      // 4xx/5xx — the service responded with an error. The body should have
      // an "error" field with the message.
      let errMsg = `Browser service returned ${response.status}`
      try {
        const body = await response.json()
        if (body?.error) errMsg = body.error
      } catch {
        // ignore — use the generic message
      }
      return { success: false, data: null, error: errMsg }
    }
    const body = await response.json()
    if (!body?.ok) {
      return { success: false, data: null, error: body?.error || "Browser action failed" }
    }
    return { success: true, data: body }
  } catch (err: any) {
    // The service is down (ECONNREFUSED) or Playwright isn't installed.
    // Both are graceful failures — the agent loop will fall back to ask_user.
    return {
      success: false,
      data: null,
      error: `Browser service unavailable: ${err?.message || "fetch failed"}. Run 'bun run dev' in mini-services/copilot-browser/ and 'npx playwright install chromium' to enable browser-use.`,
    }
  }
})
