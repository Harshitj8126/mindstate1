# R5 Marketer — Phase 3 Implementation Prompt
## Proactive Detection + Cross-Agent Orchestration

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R5-MARKETER-PRD.md` — read sections 3.1 (Proactive Opportunity Detection), 3.7 (Cross-Agent Coordination), 5 (Integration Points).
> **Previous phases:** Phase 1A built the intelligence engine. Phase 1B built broadcast generation + segmentation + execution. Phase 2 built campaign planning + multi-step drips.
> **Estimated effort:** 2 weeks, ~1,000 LOC, ~40 test assertions.
> **Goal:** After this phase, R5 subscribes to events from R7/R3/R6 (festival.upcoming, sentiment.trend_down, churn.risk) and publishes events to R2/R6 (campaign.proposed). R5 coordinates with the other AI Employees in real-time via the event bus.

---

## MISSION

Phase 1A-2 gave R5 the ability to detect opportunities on its daily tick. But marketing opportunities also arise from **real-time events** — R7 detects a festival, R3 detects a sentiment decline, R7 detects churn risk. This phase wires R5 into the cross-agent event bus so it reacts to events in real-time (not just on the daily tick).

---

## STEP 1 — Event Bus Subscriptions (`src/lib/r5-marketer/event-subscriptions.ts`)

### 1.1 `initializeR5EventSubscriptions(): void`

Subscribes R5 to the following event bus topics:

| Event | Source | R5's action |
|---|---|---|
| `campaign.proposed` (from R7's festival detection) | R7 | If the event data includes a festival opportunity → generate a festival campaign proposal |
| `sentiment.trend_down` (from R3/R6) | R3/R6 | Pause active campaigns + propose a satisfaction survey broadcast |
| `churn.risk` (from R7's churn detector) | R7 | If the customer has high churn risk → generate a winback campaign proposal targeting that customer |

### 1.2 Event handlers

```typescript
eventBus.subscribe("campaign.proposed", async (event) => {
  if (event.data.opportunityType === "festival") {
    const { generateCampaignProposal } = await import("./campaign-proposal-generator")
    await generateCampaignProposal(event.tenantId, {
      type: "festival",
      severity: "high",
      title: `Festival Campaign: ${event.data.festivalName}`,
      description: `R7 detected ${event.data.festivalName} in ${event.data.daysUntil} days. Generate a festival drip campaign.`,
      actionType: "campaign",
      actionData: { festivalName: event.data.festivalName, daysUntil: event.data.daysUntil },
      estimatedReach: event.data.estimatedReach || 100,
      estimatedRevenue: event.data.estimatedRevenue || 5000,
      estimatedCost: 100,
    })
  }
})

eventBus.subscribe("sentiment.trend_down", async (event) => {
  // Pause active campaigns for this tenant
  const { pauseActiveCampaigns } = await import("./campaign-executor")
  await pauseActiveCampaigns(event.tenantId)
  // Propose a satisfaction survey
  const { generateBroadcastContent } = await import("./broadcast-generator")
  // ... create a survey broadcast proposal
})

eventBus.subscribe("churn.risk", async (event) => {
  const { generateCampaignProposal } = await import("./campaign-proposal-generator")
  await generateCampaignProposal(event.tenantId, {
    type: "churn_winback",
    severity: "high",
    title: `Winback Campaign: ${event.data.customerName}`,
    description: `Customer ${event.data.customerName} has churn risk ${event.data.churnRiskScore}%. Propose a winback sequence.`,
    actionType: "campaign",
    actionData: { customerId: event.data.customerId, customerName: event.data.customerName, churnRiskScore: event.data.churnRiskScore },
    estimatedReach: 1,
    estimatedRevenue: event.data.lifetimeValue * 0.3,
    estimatedCost: 10,
  })
})
```

---

## STEP 2 — Event Publishing (`src/lib/r5-marketer/event-publishing.ts`)

### 2.1 Events R5 publishes

| Event | When | Data |
|---|---|---|
| `campaign.proposed` | R5 creates a campaign proposal | `{ proposalId, campaignType, estimatedReach, estimatedRevenue }` |
| `review.draft_ready` | R5 creates any proposal (broadcast/campaign/promotion) | `{ proposalId, proposalType, title }` → R7 includes in the next briefing |
| `broadcast.sent` | R5 executes an approved broadcast | `{ broadcastId, recipientCount, sentCount }` → R6 tracks in the marketing report |

### 2.2 `publishR5Event(tenantId, topic, data): Promise<void>`

Wrapper around `eventBus.emit` that also records the event in `AiActionLog`:

```typescript
export async function publishR5Event(tenantId: string, topic: EventTopic, data: Record<string, any>): Promise<void> {
  await eventBus.emit(topic, { tenantId, roleId: "R5", data })
  await db.aiActionLog.create({
    data: {
      tenantId,
      roleId: "R5",
      actionType: `event:${topic}`,
      behaviorMode: "predictive",
      result: `Published event: ${topic}`,
      duration: 0,
    },
  })
}
```

---

## STEP 3 — Cross-Agent Coordination

### 3.1 R7 → R5 (festival opportunity)

When R7's proactive detector detects a festival within 12 days, it emits `campaign.proposed` with `opportunityType: "festival"`. R5's event subscription:
1. Receives the event.
2. Calls `generateCampaignProposal` (Phase 2) with the festival data.
3. Creates an `AiActionProposal` with `proposalType: "campaign"`.
4. Publishes `review.draft_ready` → R7 includes in the next briefing.

### 3.2 R3/R6 → R5 (sentiment decline)

When R3/R6 detects declining customer sentiment, it emits `sentiment.trend_down`. R5's event subscription:
1. Receives the event.
2. Calls `pauseActiveCampaigns` — sets all active `CampaignSequence` rows to `status: "paused"`.
3. Creates an `AiActionProposal` with `proposalType: "broadcast"` for a satisfaction survey.
4. Notifies the owner via R7 (publishes `review.draft_ready`).

### 3.3 R7 → R5 (churn risk)

When R7 detects a high-risk churn customer, it emits `churn.risk`. R5's event subscription:
1. Receives the event.
2. Calls `generateCampaignProposal` with the customer data.
3. Creates a targeted winback campaign proposal for that specific customer.
4. Publishes `review.draft_ready`.

### 3.4 R5 → R6 (campaign compliance check)

When R5 creates a campaign proposal, it publishes `campaign.proposed` with the campaign details. R6 (Back-Office) can check if the offer complies with pricing/GST regulations.

### 3.5 R5 → R7 (new proposal notification)

When R5 creates any proposal, it publishes `review.draft_ready`. R7's event subscription includes the proposal in the next briefing.

---

## STEP 4 — Initialize on R5 Activation

### 4.1 `initializeR5OnActivation(tenantId): Promise<void>`

Called when R5 is activated for a tenant (from the subscription activation route):
1. `seedComplianceItems` (from R7's compliance-tracker — R5 needs compliance data too).
2. `autoSegmentCustomers` (Phase 1B — create initial segments).
3. `computeR5Preferences` (initialize `R5MarketingPreferences` with defaults).
4. Subscribe to the event bus topics (Phase 3 — `initializeR5EventSubscriptions`).

---

## STEP 5 — Tests

Create `tests/r5-phase-3.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | initializeR5EventSubscriptions subscribes to 3 topics | 3 |
| 2 | festival event → R5 creates a campaign proposal | 3 |
| 3 | sentiment.trend_down event → R5 pauses campaigns | 3 |
| 4 | churn.risk event → R5 creates a winback proposal | 3 |
| 5 | publishR5Event writes AiActionLog row | 2 |
| 6 | R5 publishes campaign.proposed on proposal creation | 2 |
| 7 | R5 publishes review.draft_ready → R7 includes in briefing | 2 |
| 8 | initializeR5OnActivation seeds segments | 3 |
| 9 | initializeR5OnActivation initializes preferences | 2 |
| 10 | Event handlers are idempotent (don't create duplicate proposals) | 2 |
| 11 | All source files exist + exports | 10 |

Total: ~40 assertions.

---

## CRITICAL — Do Not

1. **Do NOT create duplicate proposals from events.** Before creating a proposal from an event, check if a similar proposal already exists (same type + same audience + within 24 hours).
2. **Do NOT pause campaigns without notifying the owner.** When pausing campaigns due to sentiment decline, always create a notification (via `review.draft_ready` → R7 briefing).
3. **Do NOT subscribe to events that R5 can't handle.** Only subscribe to `campaign.proposed`, `sentiment.trend_down`, and `churn.risk`.
4. **Do NOT publish events with customer PII.** Use customer IDs, not phone numbers or names, in event payloads.

---

## NEXT PHASE HANDOFF

Phase 4 (ASSET Promotions + A/B Testing) depends on:
- Event subscriptions (Phase 3) — to receive festival opportunities for ASSET promotions
- Proposal generator (Phase 1A) — to create ASSET promotion proposals
- Broadcast executor (Phase 1B) — the execution pattern (reused for ASSET promotions)

---

**END OF PHASE 3 PROMPT**
