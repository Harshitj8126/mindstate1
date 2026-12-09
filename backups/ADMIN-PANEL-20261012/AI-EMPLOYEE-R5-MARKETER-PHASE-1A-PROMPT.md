# R5 Marketer — Phase 1A Implementation Prompt
## Marketing Intelligence Engine

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R5-MARKETER-PRD.md` — read sections 3.1 (Proactive Opportunity Detection), 4 (Architecture), 4.2 (Workspace Access), 4.3 (Output Model) before starting.
> **Previous AI Employees:** R1 Receptionist (6 phases, fully built). R7 Personal Assistant (6 phases + deep validation, fully built). This is the 3rd AI Employee — R5 Marketer.
> **Estimated effort:** 2 weeks, ~1,200 LOC, ~50 test assertions.
> **Goal:** After this phase, R5 has a marketing intelligence engine that loads business context, detects 8 types of marketing opportunities, generates AiActionProposal rows, and runs on a daily cron at 9 AM IST.

---

## MISSION

R5 Marketer is the AI Marketing Manager. Unlike R1 (conversation-based) and R7 (conversation-based), R5 is **proposal-driven**: it runs on a schedule, analyzes business data, detects marketing opportunities, and creates AiActionProposal rows that surface in the owner's Pending Proposals panel for review + approval.

This phase builds the foundation: the marketing context builder, the opportunity detector (8 types), the proposal generator, and the daily tick cron. No broadcast content generation or campaign planning yet — those are Phase 1B and Phase 2.

---

## STEP 1 — Schema Changes

Add 1 new Prisma model:

```prisma
model R5MarketingPreferences {
  id                    String   @id @default(cuid())
  tenantId              String   @unique
  approvedCampaignTypes String? // JSON: { "festival": 0.8, "winback": 0.3 }
  preferredBroadcastTime String? // "09:00"
  preferredOfferType    String? // "percentage" | "flat" | "bogo" | "free_shipping"
  preferredTone         String? // "formal" | "casual" | "festive"
  ignoredOpportunities  String? // JSON: ["slow_stock", "seasonal_trend"]
  lastBroadcastAt       DateTime?
  lastCampaignAt        DateTime?
  createdAt             DateTime @default(now())
  updatedAt             DateTime @updatedAt

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
}
```

Add to Tenant: `r5MarketingPreferences R5MarketingPreferences?`.
Run `bun run db:push`.

---

## STEP 2 — Marketing Context Builder (`src/lib/r5-marketer/marketing-context-builder.ts`)

### 2.1 `buildMarketingContext(tenantId): Promise<R5MarketingContext>`

Loads all the data R5 needs to make marketing decisions:

```typescript
export interface R5MarketingContext {
  tenantId: string
  businessType: string
  businessName: string
  // Customer intelligence
  totalCustomers: number
  vipCustomers: number
  atRiskCustomers: number
  churnedCustomers: number
  newCustomers: number
  avgLTV: number
  // Sales data (last 30 days)
  last30DaysRevenue: number
  last30DaysOrders: number
  last30DaysNewCustomers: number
  topProducts: Array<{ name: string; qty: number; revenue: number }>
  // Festival data
  upcomingFestival: { name: string; daysUntil: number; demandSignals: string[]; multiplier: number } | null
  // Campaign history (last 90 days)
  recentCampaigns: Array<{ type: string; status: string; responseRate: number; revenueAttributed: number }>
  // Sentiment
  avgSentiment: number  // -1 to +1
  sentimentTrend: "up" | "down" | "stable"
  // Segments
  segments: Array<{ name: string; memberCount: number }>
  // Slow-moving stock
  slowMovingItems: Array<{ name: string; stock: number; daysSinceLastSale: number }>
}
```

Uses `vertical-dispatchers.ts` (getCustomerLTV, getOrderHistory) + `kirana-festivals.ts` + `customer-scoring.ts` + direct DB queries.

### 2.2 Per-vertical dispatch

The context builder dispatches per `businessType` (same pattern as R7's `context-builder.ts`):
- Revenue: OrderEvent (retail), RestOrder (restaurant), SalonInvoice (salon), CoachingFeeRecord (coaching), UniversalInvoice (msme).
- Products: OrderEvent.items JSON (retail), RestOrder.items (restaurant), SalonInvoice.itemsJson (salon).
- Slow-moving stock: InventoryItem (retail/kirana), RestInventory (restaurant), SalonProduct (salon), MedDrug (medical).

---

## STEP 3 — Opportunity Detector (`src/lib/r5-marketer/opportunity-detector.ts`)

### 3.1 `R5Opportunity` type

```typescript
export interface R5Opportunity {
  type: "festival" | "churn_winback" | "slow_stock" | "cross_sell" | "upsell" | "seasonal_trend" | "sentiment_decline" | "ab_test"
  severity: "high" | "medium" | "low"
  title: string        // human-readable summary
  description: string  // detailed business rationale
  actionType: "broadcast" | "campaign" | "asset-promotion"  // what R5 will propose
  actionData: any      // the proposal payload (broadcast content, campaign steps, audience criteria)
  estimatedReach: number // how many customers will be targeted
  estimatedRevenue: number // estimated revenue from this opportunity
  estimatedCost: number   // estimated cost (WhatsApp API + ASSET)
}
```

### 3.2 The 8 detectors

Each: `async function detect{Type}(ctx: R5MarketingContext): Promise<R5Opportunity | null>`

| # | Detector | What it checks | Severity | Action type |
|---|---|---|---|---|
| 1 | `detectFestivalOpportunity` | Next festival from `kirana-festivals.ts` within `festivalLeadDays` (7 days). Historical sales multiplier from `demandSignals`. | high | broadcast |
| 2 | `detectChurnWinback` | Customers with `churnRiskScore > 70` + `lastVisitAt > 45 days`. Count + total LTV at risk. | high | campaign (winback sequence) |
| 3 | `detectSlowStock` | InventoryItem with `quantityInStock > reorderLevel * 3` + no OrderEvent for this product in 30 days. Estimated clearance revenue. | medium | broadcast (clearance discount) |
| 4 | `detectCrossSell` | Co-purchase pattern mining from OrderEvent.items. If >20% of customers who bought A also bought B, and >50 customers bought A but not B → cross-sell opportunity. | medium | broadcast |
| 5 | `detectUpsell` | Customers with `lifetimeValue > ₹10,000` + `averageOrderValue < ₹500`. Count + estimated upsell revenue (assume 10% conversion at 2× AOV). | medium | broadcast |
| 6 | `detectSeasonalTrend` | Weather-demand matrix from `kirana-festivals.ts` (hot/monsoon/cold → demand signals). Current season + demand spikes. | low | broadcast |
| 7 | `detectSentimentDecline` | `avgSentiment < sentimentDropThreshold` (-0.2) OR `sentimentTrend === "down"`. Propose pausing active campaigns. | high | campaign.pause |
| 8 | `detectABTestOpportunity` | Last broadcast had >100 recipients + >10% response rate. Propose A/B test for the next broadcast. | low | broadcast (A/B test) |

### 3.3 `detectAllOpportunities(ctx): Promise<R5Opportunity[]>`

Runs all 8 detectors. Filters out nulls. Sorts by severity (high > medium > low). Returns max 5 opportunities (to avoid proposal spam).

---

## STEP 4 — Proposal Generator (`src/lib/r5-marketer/proposal-generator.ts`)

### 4.1 `generateProposal(tenantId, opportunity): Promise<AiActionProposal>`

Converts an `R5Opportunity` into an `AiActionProposal` row:

```typescript
await db.aiActionProposal.create({
  data: {
    tenantId,
    roleId: "R5",
    proposalType: opportunity.actionType,  // "broadcast" | "campaign" | "asset-promotion"
    title: opportunity.title,
    description: opportunity.description,
    actionData: JSON.stringify({
      source: "r5_marketer",
      opportunityType: opportunity.type,
      ...opportunity.actionData,
    }),
    status: "pending",
    autonomyTier: 2,  // approval_gated
    priority: opportunity.severity === "high" ? "high" : "medium",
    estimatedReach: opportunity.estimatedReach,
    estimatedValuePaise: Math.round(opportunity.estimatedRevenue * 100),
    estimatedCostPaise: Math.round(opportunity.estimatedCost * 100),
  },
})
```

### 4.2 `generateAllProposals(tenantId, opportunities): Promise<number>`

Loops through opportunities, calls `generateProposal` for each, returns the count of proposals created. Checks for duplicates (same type + same audience + within 24 hours) before creating.

---

## STEP 5 — Daily Tick Cron (`src/app/api/v1/cron/r5-daily-tick/route.ts`)

```
GET/POST /api/v1/cron/r5-daily-tick?secret=R5_CRON_SECRET
```

For each tenant with `AiEmployeeRoleConfig { roleId: "R5", isActive: true }`:
1. `buildMarketingContext(tenantId)`
2. `detectAllOpportunities(ctx)`
3. `generateAllProposals(tenantId, opportunities)`
4. Return: `{ tenantsProcessed, opportunitiesDetected, proposalsGenerated }`.

Auth: `?secret=R5_CRON_SECRET` (401 if missing or wrong).

---

## STEP 6 — Tests

Create `tests/r5-phase-1a.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | R5MarketingPreferences model accessible | 2 |
| 2 | buildMarketingContext loads customer data | 3 |
| 3 | buildMarketingContext loads sales data | 2 |
| 4 | buildMarketingContext loads festival data | 2 |
| 5 | detectFestivalOpportunity finds upcoming festival | 3 |
| 6 | detectChurnWinback finds at-risk customers | 3 |
| 7 | detectSlowStock finds slow-moving items | 2 |
| 8 | detectSentimentDecline detects negative sentiment | 2 |
| 9 | detectAllOpportunities returns sorted array | 2 |
| 10 | generateProposal creates AiActionProposal row | 3 |
| 11 | generateProposal checks for duplicates | 2 |
| 12 | generateAllProposals returns count | 2 |
| 13 | Daily tick cron requires R5_CRON_SECRET | 2 |
| 14 | Daily tick cron runs for active R5 tenants | 3 |
| 15 | All source files exist + exports | 10 |

Total: ~50 assertions.

---

## CRITICAL — Do Not

1. **Do NOT create proposals without owner approval.** All proposals are `autonomyTier: 2` (approval_gated). R5 never auto-executes.
2. **Do NOT include customer PII in proposal descriptions.** Use counts + segment names, not individual customer names.
3. **Do NOT exceed 5 proposals per day per tenant.** Max 5 opportunities → max 5 proposals. Batch the rest into the next daily tick.
4. **Do NOT use expensive LLMs for opportunity detection.** The detectors are all database queries — no LLM calls. LLM calls start in Phase 1B (broadcast content generation).
5. **Do NOT create duplicate proposals.** Before creating, check if a similar proposal (same type + same audience + within 24 hours) already exists.

---

## NEXT PHASE HANDOFF

Phase 1B (Broadcast Generation + Segmentation) depends on:
- R5MarketingContext (Phase 1A) — the context builder
- R5Opportunity (Phase 1A) — the opportunity type
- generateProposal (Phase 1A) — the proposal creation mechanism

Phase 1B will:
1. Build the AI broadcast content generator (uses simpleChat to generate WhatsApp messages in 12 languages)
2. Build the auto-segmentation engine (creates/updates segments based on LTV, churn, purchase history)
3. Build the proposal → approval → execution flow (proposal → owner approves → broadcast created + sent)
4. Wire the broadcast performance tracker (delivery, reads, replies)

---

**END OF PHASE 1A PROMPT**
