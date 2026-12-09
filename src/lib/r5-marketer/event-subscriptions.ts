// src/lib/r5-marketer/event-subscriptions.ts
//
// R5 Marketer — Phase 3: Event Bus Subscriptions.
//
// Subscribes R5 to 3 event bus topics from other AI Employees:
//   1. campaign.proposed (from R7's festival detection) → R5 generates a festival campaign proposal
//   2. sentiment.trend_down (from R3/R6) → R5 pauses active campaigns + proposes a satisfaction survey
//   3. churn.risk (from R7's churn detector) → R5 generates a winback campaign proposal
//
// Phase 3 Do Not #1: Event handlers are idempotent — they check for duplicate
// proposals (same type + same audience + within 24h) before creating.
// Phase 3 Do Not #4: Event payloads use customer IDs, not phone numbers or names.

import { eventBus, type AgentEvent } from "../ai-employee-event-bus"
import { db } from "@/lib/db"

// ─── 1.1 initializeR5EventSubscriptions ─────────────────────────────────────

let initialized = false

export function initializeR5EventSubscriptions(): void {
  if (initialized) {
    console.log("[r5-events] Already initialized — skipping duplicate subscription")
    return
  }
  initialized = true

  // ─── 1. campaign.proposed (from R7's festival detection) ──────────────
  eventBus.subscribe("campaign.proposed", async (event: AgentEvent) => {
    try {
      if (event.data?.opportunityType === "festival") {
        await handleFestivalEvent(event)
      }
    } catch (err: any) {
      console.error("[r5-events] festival handler failed:", err?.message || err)
    }
  })

  // ─── 2. sentiment.trend_down (from R3/R6) ──────────────────────────────
  eventBus.subscribe("sentiment.trend_down", async (event: AgentEvent) => {
    try {
      await handleSentimentDeclineEvent(event)
    } catch (err: any) {
      console.error("[r5-events] sentiment handler failed:", err?.message || err)
    }
  })

  // ─── 3. churn.risk (from R7's churn detector) ──────────────────────────
  // Phase 3 deep validation: R7 now emits "churn.risk" (was "sentiment.trend_down"
  // which incorrectly triggered campaign pausing instead of winback generation)
  eventBus.subscribe("churn.risk", async (event: AgentEvent) => {
    try {
      if (event.data?.customerId || event.data?.customerName) {
        await handleChurnRiskEvent(event)
      }
    } catch (err: any) {
      console.error("[r5-events] churn handler failed:", err?.message || err)
    }
  })

  console.log("[r5-events] Subscribed to: campaign.proposed, sentiment.trend_down, churn.risk")
}

// ─── 1.2 Festival event handler ──────────────────────────────────────────────

async function handleFestivalEvent(event: AgentEvent): Promise<void> {
  const tenantId = event.tenantId
  const festivalName = event.data?.festivalName || event.data?.name || "Festival"
  const daysUntil = event.data?.daysUntil || 7

  // Phase 3 Do Not #1: Check for duplicates (festival campaign within 24h)
  const existing = await db.aiActionProposal.findFirst({
    where: {
      tenantId,
      roleId: "R5",
      proposalType: "campaign",
      status: "pending",
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    },
    select: { id: true, actionData: true },
  }).catch(() => null)

  if (existing) {
    try {
      const data = JSON.parse(existing.actionData || "{}")
      if (data.opportunityType === "festival" && data.festivalName === festivalName) {
        return // Duplicate — skip
      }
    } catch {}
  }

  // Generate the festival campaign proposal
  const { generateCampaignProposal } = await import("./campaign-proposal-generator")
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true, businessType: true },
  })

  if (!tenant) return

  const proposalId = await generateCampaignProposal(
    tenantId,
    {
      type: "festival",
      severity: "high",
      title: `Festival Campaign: ${festivalName}`,
      description: `R7 detected ${festivalName} in ${daysUntil} days via the event bus. Generate a festival drip campaign.`,
      actionType: "campaign",
      actionData: { festivalName, daysUntil, offer: "20% off" },
      estimatedReach: event.data?.estimatedReach || 100,
      estimatedRevenue: event.data?.estimatedRevenue || 5000,
      estimatedCost: 100,
    },
    tenant.name,
    tenant.businessType,
  )

  if (proposalId) {
    // Publish review.draft_ready → R7 includes in the next briefing
    const { publishR5Event } = await import("./event-publishing")
    await publishR5Event(tenantId, "review.draft_ready", {
      proposalId,
      proposalType: "campaign",
      title: `Festival Campaign: ${festivalName}`,
    })
  }
}

// ─── 1.3 Sentiment decline event handler ─────────────────────────────────────

async function handleSentimentDeclineEvent(event: AgentEvent): Promise<void> {
  const tenantId = event.tenantId

  // 1. Pause active campaigns
  const { pauseActiveCampaigns } = await import("./campaign-executor")
  const pauseResult = await pauseActiveCampaigns(tenantId)

  // 2. Create a satisfaction survey broadcast proposal (idempotent — check for duplicates)
  const existing = await db.aiActionProposal.findFirst({
    where: {
      tenantId,
      roleId: "R5",
      proposalType: "broadcast",
      status: "pending",
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    },
    select: { id: true, actionData: true },
  }).catch(() => null)

  if (existing) {
    try {
      const data = JSON.parse(existing.actionData || "{}")
      if (data.opportunityType === "sentiment_decline") return // Duplicate — skip
    } catch {}
  }

  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true },
  })
  if (!tenant) return

  await db.aiActionProposal.create({
    data: {
      tenantId,
      roleId: "R5",
      proposalType: "broadcast",
      title: "Customer Satisfaction Survey",
      description: `Customer sentiment is declining. ${pauseResult.paused} active campaigns have been paused. Propose a satisfaction survey broadcast.`,
      actionData: JSON.stringify({
        source: "r5_marketer",
        opportunityType: "sentiment_decline",
        content: `Hi, we'd love to hear from you! How was your recent experience with ${tenant.name}? Reply 1-5 to rate. 🙏`,
        audienceType: "all",
      }),
      status: "pending",
      autonomyTier: 2,
      priority: "high",
    },
  })

  // Notify the owner via R7
  const { publishR5Event } = await import("./event-publishing")
  await publishR5Event(tenantId, "review.draft_ready", {
    proposalId: null,
    proposalType: "broadcast",
    title: "Customer Satisfaction Survey (sentiment decline detected)",
  })
}

// ─── 1.4 Churn risk event handler ─────────────────────────────────────────────

async function handleChurnRiskEvent(event: AgentEvent): Promise<void> {
  const tenantId = event.tenantId
  const customerId = event.data?.customerId
  const churnRiskScore = event.data?.churnRiskScore || 80

  // Phase 3 Do Not #4: Do NOT publish events with customer PII. Use customer
  // IDs, not phone numbers or names, in event payloads. We use a truncated
  // customerId (first 8 chars) as a PII-safe label that the owner can still
  // match to the customer list in the dashboard.
  const customerLabel = customerId ? `customer ${String(customerId).slice(0, 8)}` : "unknown customer"

  // Phase 3 Do Not #1: Check for duplicates (winback campaign for this customer within 24h)
  const existing = await db.aiActionProposal.findFirst({
    where: {
      tenantId,
      roleId: "R5",
      proposalType: "campaign",
      status: "pending",
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    },
    select: { id: true, actionData: true },
  }).catch(() => null)

  if (existing) {
    try {
      const data = JSON.parse(existing.actionData || "{}")
      if (data.opportunityType === "churn_winback" && data.customerId === customerId) {
        return // Duplicate — skip
      }
    } catch {}
  }

  // Look up the customer's lifetimeValue for the estimated revenue
  let lifetimeValue = 5000 // default
  if (customerId) {
    const customer = await db.customer.findUnique({
      where: { id: customerId },
      select: { lifetimeValue: true },
    }).catch(() => null)
    if (customer?.lifetimeValue) lifetimeValue = customer.lifetimeValue
  }

  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true, businessType: true },
  })
  if (!tenant) return

  const { generateCampaignProposal } = await import("./campaign-proposal-generator")
  const proposalId = await generateCampaignProposal(
    tenantId,
    {
      type: "churn_winback",
      severity: "high",
      title: `Winback Campaign: ${customerLabel}`,
      description: `${customerLabel} has churn risk ${churnRiskScore}%. Propose a 30/60/90-day winback sequence.`,
      actionType: "campaign",
      // PII-safe actionData — customerId only, no customerName (the executor
      // looks up the name from the DB when building the winback message)
      actionData: { customerId, churnRiskScore },
      estimatedReach: 1,
      estimatedRevenue: lifetimeValue * 0.3,
      estimatedCost: 10,
    },
    tenant.name,
    tenant.businessType,
  )

  if (proposalId) {
    const { publishR5Event } = await import("./event-publishing")
    await publishR5Event(tenantId, "review.draft_ready", {
      proposalId,
      proposalType: "campaign",
      title: `Winback Campaign: ${customerLabel}`,
    })
  }
}

// ─── Helper: reset initialized flag (for tests) ──────────────────────────────

export function resetR5EventSubscriptions(): void {
  initialized = false
}
