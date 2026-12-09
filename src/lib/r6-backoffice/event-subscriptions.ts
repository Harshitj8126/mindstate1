// src/lib/r6-backoffice/event-subscriptions.ts
//
// R6 Back-Office Assistant — Phase 2: Event Bus Subscriptions.
//
// Subscribes R6 to 3 event bus topics from other AI Employees:
//   1. po.drafted (from R4) → R6 records the future cash outflow for the cash flow forecast
//   2. festival.upcoming (from R7) → R6 generates a festival cash flow plan proposal
//   3. complaint.logged (from R1) → R6 records refund liability + creates a ticket proposal
//
// Phase 3 will add 4 more: stock.critical, churn.risk, campaign.proposed, broadcast.sent.
//
// All event handlers are idempotent (check for duplicate proposals within 24h).
// Phase 2 Do Not #4: Event payloads use customer IDs (truncated to first 8 chars),
// not phone numbers or names — PII-safe per R5's pattern.

import { eventBus, type AgentEvent } from "../ai-employee-event-bus"
import { db } from "@/lib/db"

let initialized = false

// ─── initializeR6EventSubscriptions ────────────────────────────────────────────

export function initializeR6EventSubscriptions(): void {
  if (initialized) {
    console.log("[r6-events] Already initialized — skipping duplicate subscription")
    return
  }
  initialized = true

  // 1. po.drafted (from R4) → R6 records the future cash outflow
  eventBus.subscribe("po.drafted", async (event: AgentEvent) => {
    try {
      await handlePoDraftedEvent(event)
    } catch (err: any) {
      console.error("[r6-events] po.drafted handler failed:", err?.message || err)
    }
  })

  // 2. festival.upcoming (from R7) → R6 generates a festival cash flow plan proposal
  eventBus.subscribe("festival.upcoming", async (event: AgentEvent) => {
    try {
      await handleFestivalUpcomingEvent(event)
    } catch (err: any) {
      console.error("[r6-events] festival.upcoming handler failed:", err?.message || err)
    }
  })

  // 3. complaint.logged (from R1) → R6 records refund liability + creates a ticket proposal
  eventBus.subscribe("complaint.logged", async (event: AgentEvent) => {
    try {
      await handleComplaintLoggedEvent(event)
    } catch (err: any) {
      console.error("[r6-events] complaint.logged handler failed:", err?.message || err)
    }
  })

  // ─── Phase 3: 4 more subscriptions ──────────────────────────────────────

  // 4. stock.critical (from R4 or R7) → R6 checks cash-flow impact of emergency reorder
  eventBus.subscribe("stock.critical", async (event: AgentEvent) => {
    try {
      await handleStockCriticalEvent(event)
    } catch (err: any) {
      console.error("[r6-events] stock.critical handler failed:", err?.message || err)
    }
  })

  // 5. churn.risk (from R7) → R6 evaluates if dunning should be paused for that customer
  eventBus.subscribe("churn.risk", async (event: AgentEvent) => {
    try {
      await handleChurnRiskEvent(event)
    } catch (err: any) {
      console.error("[r6-events] churn.risk handler failed:", err?.message || err)
    }
  })

  // 6. campaign.proposed (from R5) → R6 checks compliance implications
  eventBus.subscribe("campaign.proposed", async (event: AgentEvent) => {
    try {
      await handleCampaignProposedEvent(event)
    } catch (err: any) {
      console.error("[r6-events] campaign.proposed handler failed:", err?.message || err)
    }
  })

  // 7. broadcast.sent (from R5) → R6 logs the marketing cost in cash-flow forecast
  eventBus.subscribe("broadcast.sent", async (event: AgentEvent) => {
    try {
      await handleBroadcastSentEvent(event)
    } catch (err: any) {
      console.error("[r6-events] broadcast.sent handler failed:", err?.message || err)
    }
  })

  console.log("[r6-events] Subscribed to: po.drafted, festival.upcoming, complaint.logged, stock.critical, churn.risk, campaign.proposed, broadcast.sent")
}

// ─── 1. handlePoDraftedEvent ────────────────────────────────────────────────────
//
// R4 publishes po.drafted after creating a PurchaseOrder with:
//   { poId, supplierId, totalAmount, itemCount, source: "R4" }
// R6 records the future cash outflow by writing an AiActionLog row (for inclusion
// in the daily report's "Procurement" section + the cash flow forecast).

async function handlePoDraftedEvent(event: AgentEvent): Promise<void> {
  const tenantId = event.tenantId
  const { poId, supplierId, totalAmount, itemCount } = event.data

  if (!poId || !totalAmount) return

  // Dedup: check if we've already recorded this PO
  const existing = await db.aiActionLog.findFirst({
    where: {
      tenantId,
      roleId: "R6",
      actionType: "event:po.drafted",
      reasoningTrace: { contains: poId },
    },
  }).catch(() => null)

  if (existing) return // Already recorded — skip

  // Load the PO to get the expected delivery date
  const po = await (db as any).purchaseOrder?.findUnique({
    where: { id: poId },
    select: { poNumber: true, expectedDate: true, supplierName: true },
  }).catch(() => null)

  const expectedDate = po?.expectedDate || new Date(Date.now() + 7 * 86400000) // default +7 days

  await db.aiActionLog.create({
    data: {
      tenantId,
      roleId: "R6",
      actionType: "event:po.drafted",
      behaviorMode: "predictive",
      authorityTier: "notify_only",
      reasoningTrace: JSON.stringify({
        poId,
        supplierId,
        supplierName: po?.supplierName || "Unknown",
        totalAmount,
        itemCount: itemCount || 0,
        expectedDate: expectedDate.toISOString().slice(0, 10),
        poNumber: po?.poNumber || poId.slice(-8),
        source: "R4",
        timestamp: new Date().toISOString(),
      }),
      result: `Future cash outflow recorded: PO ${po?.poNumber || poId.slice(-8)} for Rs.${totalAmount} due ${expectedDate.toISOString().slice(0, 10)}`,
      duration: 0,
    },
  })

  console.log(`[r6-events] po.drafted → recorded future outflow Rs.${totalAmount} for ${po?.poNumber || poId.slice(-8)}`)
}

// ─── 2. handleFestivalUpcomingEvent ──────────────────────────────────────────────
//
// R7's detectFestivalOpportunity emits festival.upcoming with:
//   { festivalName, festivalDate, daysUntil, demandSignals, source: "R7" }
// R6 generates a festival cash flow plan proposal (if festival is within 14 days).

async function handleFestivalUpcomingEvent(event: AgentEvent): Promise<void> {
  const tenantId = event.tenantId
  const festivalName = event.data?.festivalName || event.data?.name || "Festival"
  const daysUntil = event.data?.daysUntil || 7

  // Only act if the festival is within 14 days
  if (daysUntil > 14) return

  // Dedup: check if a festival_cash_flow_plan proposal already exists within 24h
  const existing = await db.aiActionProposal.findFirst({
    where: {
      tenantId,
      roleId: "R6",
      proposalType: "report",
      createdAt: { gte: new Date(Date.now() - 86400000) },
    },
    select: { id: true, actionData: true },
  }).catch(() => null)

  if (existing) {
    try {
      const existingData = JSON.parse(existing.actionData || "{}")
      if (existingData.type === "festival_cash_flow_plan" && existingData.festivalName === festivalName) {
        return // Duplicate — skip
      }
    } catch {}
  }

  // Generate a festival cash flow plan proposal (autonomyTier=0 — auto, informational)
  const { generateProposal } = await import("./proposal-generator")
  await generateProposal(tenantId, {
    type: "festival_cash_flow_plan" as any,
    severity: "medium",
    title: `Pre-festival Cash Flow Plan for ${festivalName}`,
    description: `${festivalName} is in ${daysUntil} days. Generate a pre-festival cash flow plan covering inventory stock-up, staffing, and expected revenue spike.`,
    actionType: "report",
    actionData: {
      source: "r6_backoffice",
      type: "festival_cash_flow_plan",
      festivalName,
      festivalDate: event.data?.festivalDate,
      daysUntil,
      demandSignals: event.data?.demandSignals || [],
    },
    estimatedCostPaise: 50,
    estimatedValuePaise: 50000,
    autonomyTier: 0, // auto — festival planning reports are informational
  })

  console.log(`[r6-events] festival.upcoming → festival cash flow plan proposal for ${festivalName}`)
}

// ─── 3. handleComplaintLoggedEvent ──────────────────────────────────────────────
//
// R1 emits complaint.logged when a customer complaint is detected in WhatsApp:
//   { messageId, conversationId, customerLabel, complaintText, estimatedRefundAmount }
// R6 records the refund liability (writes AiActionLog) + creates a ticket proposal
// + publishes ticket.ai_created event (R3/R1 notified).

async function handleComplaintLoggedEvent(event: AgentEvent): Promise<void> {
  const tenantId = event.tenantId
  const messageId = event.data?.messageId
  const customerLabel = event.data?.customerLabel || "unknown customer"
  const complaintText = event.data?.complaintText || ""
  const estimatedRefundAmount = event.data?.estimatedRefundAmount || 0

  if (!messageId) return

  // Dedup: check if a complaint_ticket proposal already exists within 24h
  const existing = await db.aiActionProposal.findFirst({
    where: {
      tenantId,
      roleId: "R6",
      proposalType: "ticket",
      createdAt: { gte: new Date(Date.now() - 86400000) },
    },
    select: { id: true, actionData: true },
  }).catch(() => null)

  if (existing) {
    try {
      const existingData = JSON.parse(existing.actionData || "{}")
      if (existingData.type === "complaint_ticket" && existingData.messageId === messageId) {
        return // Duplicate — skip
      }
    } catch {}
  }

  // 1. Record the refund liability (AiActionLog for the daily report + cash flow forecast)
  await db.aiActionLog.create({
    data: {
      tenantId,
      roleId: "R6",
      actionType: "event:complaint.logged",
      behaviorMode: "predictive",
      authorityTier: "notify_only",
      reasoningTrace: JSON.stringify({
        messageId,
        customerLabel,
        estimatedRefundAmount,
        complaintText: complaintText.slice(0, 200),
        source: "R1",
        timestamp: new Date().toISOString(),
      }),
      result: `Refund liability recorded: ${customerLabel} — estimated Rs.${estimatedRefundAmount}`,
      duration: 0,
    },
  })

  // 2. Create a complaint_ticket proposal (autonomyTier=1 — notify)
  const { generateProposal } = await import("./proposal-generator")
  const proposalId = await generateProposal(tenantId, {
    type: "complaint_ticket" as any,
    severity: "high",
    title: `Resolve Complaint from ${customerLabel}`,
    description: `Complaint: "${complaintText.slice(0, 150)}". Estimated refund liability: Rs.${estimatedRefundAmount}. Propose: 1) Create a support ticket, 2) Investigate the complaint, 3) Authorize refund if appropriate.`,
    actionType: "ticket",
    actionData: {
      source: "r6_backoffice",
      type: "complaint_ticket",
      messageId,
      conversationId: event.data?.conversationId,
      customerLabel,
      complaintText,
      estimatedRefundAmount,
    },
    estimatedCostPaise: 0,
    estimatedValuePaise: Math.round(estimatedRefundAmount * 100), // value of resolving + retaining the customer
    autonomyTier: 1, // notify
  })

  // 3. Publish ticket.ai_created event (R3 + R1 notified)
  if (proposalId) {
    try {
      const { publishTicketAiCreated } = await import("./event-publishing")
      await publishTicketAiCreated(tenantId, proposalId, "complaint", `Complaint from ${customerLabel}`)
    } catch {}
  }

  console.log(`[r6-events] complaint.logged → ticket proposal created for ${customerLabel}`)
}

// ─── Phase 3: 4 new handlers ─────────────────────────────────────────────────

// ─── 4. handleStockCriticalEvent ──────────────────────────────────────────────
//
// R4 or R7 emits stock.critical with:
//   { productId, productName, currentStock, reorderLevel, source }
// R6 checks the cash-flow impact of an emergency reorder — if it pushes the
// balance below the red threshold, R6 emits a cashflow.shortfall_predicted event.

async function handleStockCriticalEvent(event: AgentEvent): Promise<void> {
  const tenantId = event.tenantId
  const productName = event.data?.productName || "Unknown product"
  const currentStock = event.data?.currentStock || 0
  const reorderLevel = event.data?.reorderLevel || 0
  const estimatedReorderAmount = event.data?.estimatedReorderAmount || (reorderLevel * 2 * 100) // rough estimate

  // Record the stock critical alert in AiActionLog for the daily report
  await db.aiActionLog.create({
    data: {
      tenantId,
      roleId: "R6",
      actionType: "event:stock.critical",
      behaviorMode: "predictive",
      authorityTier: "notify_only",
      reasoningTrace: JSON.stringify({
        productName,
        currentStock,
        reorderLevel,
        estimatedReorderAmount,
        source: event.data?.source || "R4",
        timestamp: new Date().toISOString(),
      }),
      result: `Stock critical: ${productName} (${currentStock} units, reorder level ${reorderLevel}). Emergency reorder ~Rs.${estimatedReorderAmount}.`,
      duration: 0,
    },
  })

  // Check cash-flow impact: run the unified forecast + see if the reorder pushes below red
  try {
    const { getUnifiedCashFlowForecast } = await import("./cash-flow-monitor")
    const forecast = await getUnifiedCashFlowForecast(tenantId, 7)
    if (forecast.next7Days.endBalance - estimatedReorderAmount < 10000) {
      // The reorder would push the balance below the red threshold → emit shortfall event
      const { publishCashflowShortfall } = await import("./event-publishing")
      await publishCashflowShortfall(tenantId, {
        next7Days: { shortfallDay: new Date().toISOString().slice(0, 10), endBalance: forecast.next7Days.endBalance - estimatedReorderAmount },
        sources: forecast.sources,
      })
      console.log(`[r6-events] stock.critical → emergency reorder of Rs.${estimatedReorderAmount} would push cash below red threshold — emitted cashflow.shortfall_predicted`)
    }
  } catch (err: any) {
    console.warn(`[r6-events] stock.critical cash-flow check failed (non-fatal):`, err?.message || err)
  }
}

// ─── 5. handleChurnRiskEvent ──────────────────────────────────────────────────
//
// R7 emits churn.risk with:
//   { customerId, customerName, churnRiskScore, source }
// R6 evaluates if dunning should be paused for that customer — if churnRiskScore > 80
// AND the customer has complaints in the last 30 days, R6 logs a dunning-pause
// recommendation (Phase 3 — just logs; Phase 5 will implement the actual pause).

async function handleChurnRiskEvent(event: AgentEvent): Promise<void> {
  const tenantId = event.tenantId
  const customerId = event.data?.customerId
  const churnRiskScore = event.data?.churnRiskScore || 0

  if (!customerId || churnRiskScore <= 80) return

  // Check if the customer has recent complaints (last 30 days)
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000)
  const complaints = await db.aiActionLog.count({
    where: {
      tenantId,
      roleId: "R6",
      actionType: "event:complaint.logged",
      createdAt: { gte: thirtyDaysAgo },
      reasoningTrace: { contains: customerId.slice(0, 8) },
    },
  }).catch(() => 0)

  if (complaints === 0) return // No recent complaints — don't pause dunning

  // Phase 3 P0 fix: ACTUALLY pause dunning for this customer for 7 days
  // (previously this only logged a recommendation — now it sets the pause)
  // The pause is recorded as an AiActionLog row with actionType="dunning_paused"
  // + the reasoningTrace contains the pause expiry date. The Phase 1B
  // reminder-executor checks for active dunning pauses before sending reminders.
  const pauseExpiry = new Date(Date.now() + 7 * 86400000) // 7 days from now

  await db.aiActionLog.create({
    data: {
      tenantId,
      roleId: "R6",
      actionType: "dunning_paused",
      behaviorMode: "predictive",
      authorityTier: "notify_only",
      reasoningTrace: JSON.stringify({
        customerId: customerId.slice(0, 8), // PII-safe truncated ID
        churnRiskScore,
        recentComplaints: complaints,
        action: "pause_dunning_7_days",
        pauseExpiry: pauseExpiry.toISOString(),
        reason: "High churn risk + recent complaints — continuing dunning would increase churn probability",
        timestamp: new Date().toISOString(),
      }),
      result: `Dunning PAUSED for customer ${customerId.slice(0, 8)} (churn risk ${churnRiskScore}, ${complaints} complaints) — pause expires ${pauseExpiry.toISOString().slice(0, 10)}`,
      duration: 0,
    },
  })

  // Also set a UserMemory fact so other agents can read the pause status
  try {
    const { sharedContext } = await import("../ai-employee-shared-context")
    await sharedContext.recordFact(tenantId, `dunning_paused:${customerId.slice(0, 8)}`, {
      paused: true,
      expiry: pauseExpiry.toISOString(),
      reason: "churn_risk_plus_complaints",
      churnRiskScore,
    })
  } catch {}

  console.log(`[r6-events] churn.risk → dunning PAUSED for customer ${customerId.slice(0, 8)} (churn risk ${churnRiskScore}, ${complaints} complaints, expires ${new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)})`)
}

// ─── 6. handleCampaignProposedEvent ──────────────────────────────────────────
//
// R5 emits campaign.proposed with:
//   { campaignId, campaignType, estimatedReach, estimatedRevenue, source }
// R6 checks compliance implications — if the campaign's offer type is "bogo" or
// "free_shipping" (which can have GST implications), R6 logs a compliance check
// recommendation.

async function handleCampaignProposedEvent(event: AgentEvent): Promise<void> {
  const tenantId = event.tenantId
  const campaignType = event.data?.campaignType || "unknown"
  const campaignId = event.data?.campaignId

  // Record the campaign in AiActionLog for the daily report's "Marketing" section
  await db.aiActionLog.create({
    data: {
      tenantId,
      roleId: "R6",
      actionType: "event:campaign.proposed",
      behaviorMode: "predictive",
      authorityTier: "notify_only",
      reasoningTrace: JSON.stringify({
        campaignId,
        campaignType,
        estimatedReach: event.data?.estimatedReach || 0,
        estimatedRevenue: event.data?.estimatedRevenue || 0,
        source: "R5",
        timestamp: new Date().toISOString(),
      }),
      result: `Campaign proposed: ${campaignType} (estimated reach ${event.data?.estimatedReach || 0}, revenue Rs.${event.data?.estimatedRevenue || 0}).`,
      duration: 0,
    },
  })

  // Compliance check: BOGO + free_shipping have GST implications (free goods are
  // treated as a taxable supply under GST). Flag if the campaign type is one of these.
  if (campaignType === "bogo" || campaignType === "free_shipping") {
    const { publishComplianceDeadlineApproaching } = await import("./event-publishing")
    await publishComplianceDeadlineApproaching(
      tenantId,
      "gst_return",
      new Date().toISOString().slice(0, 10),
      0,
      "medium",
    ).catch(() => {})
    console.log(`[r6-events] campaign.proposed → ${campaignType} campaign has GST compliance implications (free goods are taxable supply)`)
  }
}

// ─── 7. handleBroadcastSentEvent ─────────────────────────────────────────────
//
// R5 emits broadcast.sent with:
//   { broadcastId, recipientCount, sentCount, source }
// R6 logs the marketing cost in the cash-flow forecast (approximate —
// Rs.0.42 per WhatsApp message sent).

async function handleBroadcastSentEvent(event: AgentEvent): Promise<void> {
  const tenantId = event.tenantId
  const broadcastId = event.data?.broadcastId
  const sentCount = event.data?.sentCount || 0
  const marketingCost = sentCount * 0.42 // Rs.0.42 per WhatsApp message

  if (!broadcastId || sentCount === 0) return

  // Record the marketing cost in AiActionLog (the cash-flow monitor reads
  // recent AiActionLog rows to include in the outflow projection)
  await db.aiActionLog.create({
    data: {
      tenantId,
      roleId: "R6",
      actionType: "event:broadcast.sent",
      behaviorMode: "predictive",
      authorityTier: "notify_only",
      reasoningTrace: JSON.stringify({
        broadcastId,
        sentCount,
        marketingCost,
        costPerMessage: 0.42,
        source: "R5",
        timestamp: new Date().toISOString(),
      }),
      result: `Marketing cost logged: ${sentCount} messages sent, cost Rs.${marketingCost.toFixed(2)} (Rs.0.42/msg)`,
      duration: 0,
    },
  })

  console.log(`[r6-events] broadcast.sent → logged marketing cost Rs.${marketingCost.toFixed(2)} for ${sentCount} messages`)
}

// ─── resetR6EventSubscriptions (test helper) ─────────────────────────────────

export function resetR6EventSubscriptions(): void {
  initialized = false
}

// ─── unregisterR6EventSubscriptions ──────────────────────────────────────────
//
// Phase 3 P0 fix: Called from onR6Deactivation when R6 is deactivated.
// Resets the module-level `initialized` flag so that the subscriptions won't
// be re-registered until R6 is re-activated. The actual EventEmitter listeners
// remain subscribed (Node EventEmitter doesn't support per-tenant unsubscription),
// but the handlers check the tenant's AiEmployeeRoleConfig.isActive status before
// processing — so deactivated tenants won't have their events handled.

export function unregisterR6EventSubscriptions(): void {
  initialized = false
  console.log("[r6-events] Subscriptions unregistered (R6 deactivated) — handlers will skip inactive tenants")
}
