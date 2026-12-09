# AI Employee R5 — Marketer / Marketing Manager
## Product Requirements Document (PRD)

**Version:** 1.0
**Date:** 2026-10-26
**Author:** MindStack AI / TRIPLE A
**Status:** Draft — Ready for Implementation
**Monthly Subscription:** ₹1,499/month

---

## 1. Executive Summary

R5 Marketer is the **AI Marketing Manager** — the 3rd fully state-of-the-art AI Employee in the MindStack AI platform (after R1 Receptionist and R7 Personal Assistant). R5 is a **proactive, proposal-driven** AI Employee that detects marketing opportunities, generates broadcast content, plans multi-step campaigns, segments audiences, creates ASSET promotions, and tracks campaign performance — all without the owner lifting a finger.

Unlike R1 (customer-facing conversation) and R7 (owner-facing conversation), R5 is **proposal-driven**: it runs on a daily schedule + event triggers, analyzes the business data, generates marketing proposals (broadcasts, campaigns, promotions), and surfaces them in the owner's Pending Proposals panel for review + approval. On approval, R5 executes — creating the broadcast, enrolling customers in the campaign, or launching the ASSET promotion.

R5 is the **growth engine** of the AI Employee team. It turns business data (sales, customer segments, festivals, competitor prices, sentiment) into marketing actions that drive revenue.

---

## 2. Product Vision

**For** Indian small business owners (kirana, restaurant, salon, electronics, pharmacy, coaching, MSME, real estate, travel, agency) **who** struggle to find time for marketing amidst daily operations, **R5 Marketer** is an AI Marketing Manager that proactively detects opportunities, generates compelling marketing content in 12 Indian languages, plans multi-step campaigns, and tracks performance — all for ₹1,499/month.

**Unlike** traditional marketing tools that require the owner to manually create campaigns, **R5** generates proposals automatically based on business data + festival calendar + customer intelligence — the owner just reviews and approves.

**Unlike** generic AI marketing assistants, **R5** is deeply integrated with the MindStack platform — it has access to the Copilot's 50+ tools, the customer intelligence database, the broadcast/campaign engine, the ASSET consumer marketplace, and the cross-agent event bus (receives signals from R1, R3, R7 and sends signals to R2, R6).

---

## 3. Core Capabilities (8 Capabilities)

### 3.1 Proactive Opportunity Detection (P0)

R5 proactively detects 8 types of marketing opportunities:

| Opportunity | Detection trigger | Action |
|---|---|---|
| **Festival opportunity** | Festival within `festivalLeadDays` (7 days) from `kirana-festivals.ts` | Propose a festival broadcast or campaign |
| **Churn winback** | Customer with `churnRiskScore > 70` + `lastVisitAt > 45 days` (from R7's proactive detector) | Propose a winback campaign (30/60/90 day sequence) |
| **Slow-moving stock** | InventoryItem with `quantityInStock > reorderLevel * 3` + no sales in 30 days | Propose a clearance discount broadcast |
| **Cross-sell opportunity** | Customer bought product A, customers who bought A also bought B (co-purchase pattern mining) | Propose a cross-sell broadcast to product A buyers |
| **Upsell opportunity** | Customer with `lifetimeValue > ₹10,000` + `averageOrderValue < ₹500` | Propose a premium upsell broadcast |
| **Seasonal trend** | Weather-demand matrix shows increased demand for a category (e.g., cold drinks in summer) | Propose a seasonal promotion |
| **Sentiment decline** | Customer sentiment dropped below `sentimentDropThreshold` (-0.2) (from R3/R6 event bus) | Pause active campaigns + propose a satisfaction survey |
| **A/B test opportunity** | Same broadcast sent to >100 customers with >10% response rate | Propose an A/B test for the next broadcast (subject line, offer, timing) |

### 3.2 AI Broadcast Content Generation (P0)

R5 generates WhatsApp broadcast content using the LLM (Gemini Flash — fast + cost-efficient). The content is:
- **Multilingual**: Generated in the owner's preferred language (from `R7OwnerPreferences.preferredLanguage`) or the customers' preferred language (auto-detected per recipient).
- **Personalized**: Uses the customer's name, purchase history, and segment membership to personalize the message.
- **Festival-aware**: References the upcoming festival, uses festival-specific imagery (emojis), and offers festival-appropriate discounts.
- **Format-compliant**: Under 500 characters (WhatsApp broadcast limit), uses ₹ for amounts, includes a clear CTA ("Reply YES to claim", "Visit us today").
- **A/B tested**: Generates 2 variants per broadcast (subject line / offer / timing) for A/B testing.

### 3.3 Multi-Step Campaign Planning (P0)

R5 plans + proposes multi-step campaigns using the existing campaign engine (`campaign-engine.ts`):
- **Festival drip**: 7-day sequence (Day 1: teaser, Day 3: offer, Day 5: reminder, Day 7: last chance).
- **Winback sequence**: 30/60/90-day sequence (Day 30: "We miss you", Day 60: "Special offer", Day 90: "Last chance").
- **Birthday campaign**: Day 0: "Happy birthday! Here's 10% off", Day 7: "Did you use your birthday gift?"
- **New customer welcome**: Day 0: "Welcome!", Day 3: "Here's how to order", Day 7: "First-order discount".
- **Reorder nudge**: Day 0: "Time to reorder {product}? Here's 5% off your next purchase."

R5 uses the existing `CAMPAIGN_TEMPLATES` from `campaign-templates.ts` (812 LOC — pre-built templates per industry) + generates custom campaigns via the LLM when no template fits.

### 3.4 Audience Segmentation (P0)

R5 auto-segments the customer base using the existing `Segment` + `SegmentMembership` models:
- **VIP**: `lifetimeValue > ₹50,000` + `totalOrders > 20`.
- **Regular**: `lifetimeValue > ₹5,000` + `totalOrders > 5`.
- **At-risk**: `churnRiskScore > 70`.
- **Churned**: `lastVisitAt > 90 days ago` + `totalOrders > 0`.
- **New**: `createdAt < 30 days ago`.
- **Festival buyers**: purchased during the same festival last year.
- **Cross-sell candidates**: bought product A, haven't bought product B (where A→B is a known co-purchase pattern).
- **High-LTV**: `lifetimeValue > ₹25,000`.
- **Low-engagement**: `lastVisitAt > 45 days` + `churnRiskScore > 50`.

Segments are auto-computed (`isAuto: true`) + updated daily by R5's daily tick.

### 3.5 ASSET Promotion Management (P1)

R5 manages paid promotions on the ASSET consumer marketplace:
- **Footfall promotions**: "Visit our store today for a special Diwali offer!"
- **Listing spotlights**: "Check out our new product line on our storefront."
- **Event promotions**: "Join us for a free demo this Saturday."

R5 uses the existing `asset-promotion-service.ts` + `asset-promotion-pricing.ts` + `asset-promotion-wallet.ts` + `asset-promotion-moderation.ts` infrastructure to create, price, moderate, and send promotions.

### 3.6 Campaign Performance Tracking (P0)

R5 tracks campaign performance in real-time:
- **Delivery metrics**: sent count, delivered count, failed count, read count.
- **Response metrics**: reply count, opt-out count, conversion count (replies that led to a purchase).
- **Revenue attribution**: tracks which customers who received a campaign made a purchase within 7 days.
- **ROI**: revenue attributed / cost (WhatsApp API cost + ASSET promotion cost + AI cost).
- **A/B test results**: tracks which variant (A or B) had a higher response rate.

R5 uses this data to:
- **Pause underperforming campaigns**: if delivery rate <80% or response rate <2%, propose pausing.
- **Propose follow-up broadcasts**: if a broadcast had >10% response rate, propose a follow-up.
- **Learn**: tracks which campaign types the owner approves vs rejects (via the learning service).

### 3.7 Cross-Agent Coordination (P0)

R5 coordinates with other AI Employees via the event bus:

| Event | Direction | What happens |
|---|---|---|
| `festival.upcoming` | R7 → R5 | R7 detects a festival within 12 days → R5 generates a festival campaign proposal |
| `sentiment.trend_down` | R3/R6 → R5 | R3/R6 detects declining sentiment → R5 pauses active campaigns |
| `campaign.proposed` | R5 → R2/R6 | R5 proposes a campaign → R2 enrolls at-risk customers, R6 generates a compliance check |
| `churn.risk` | R7 → R5 | R7 detects churn risk → R5 proposes a winback campaign |
| `review.draft_ready` | R5 → R7 | R5 drafts a broadcast → R7 notifies the owner "New broadcast proposal ready for review" |

### 3.8 Marketing ROI Dashboard (P1)

R5 has a dashboard tab ("Marketing" — icon: Megaphone) with 6 sub-tabs:
1. **Overview**: 6 summary cards (Campaigns Active, Broadcasts Sent, Response Rate, Revenue Attributed, ROI, Pending Proposals).
2. **Proposals**: pending marketing proposals (broadcasts, campaigns, promotions) — approve/reject.
3. **Active Campaigns**: list of active campaigns with real-time performance.
4. **Audience Segments**: auto-segmented customer lists.
5. **A/B Tests**: active + completed A/B test results.
6. **ROI**: monthly marketing ROI dashboard (revenue attributed, cost, net ROI).

---

## 4. Architecture

### 4.1 High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                        R5 Marketer Architecture                       │
│                                                                      │
│  ┌─────────────┐    ┌─────────────┐    ┌─────────────┐             │
│  │  Daily Tick  │    │ Event Trig.  │    │  Threshold  │             │
│  │  (9 AM IST)  │    │ (festival,   │    │  Triggers   │             │
│  │              │    │  sentiment)  │    │ (stock,     │             │
│  │              │    │              │    │  sentiment) │             │
│  └──────┬───────┘    └──────┬───────┘    └──────┬───────┘             │
│         │                   │                   │                    │
│         v                   v                   v                    │
│  ┌─────────────────────────────────────────────────────┐           │
│  │              R5 Marketing Intelligence Engine           │           │
│  │                                                         │           │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐ │           │
│  │  │  Context      │  │  Opportunity  │  │  Proposal    │ │           │
│  │  │  Builder      │──>│  Detector    │──>│  Generator   │ │           │
│  │  │  (sales,      │  │  (8 types)   │  │  (AiAction   │ │           │
│  │  │  customers,   │  │              │  │  Proposal)   │ │           │
│  │  │  festivals,   │  │              │  │              │ │           │
│  │  │  segments,    │  │              │  │              │ │           │
│  │  │  campaigns,   │  │              │  │              │ │           │
│  │  │  sentiment)   │  │              │  │              │ │           │
│  │  └──────────────┘  └──────────────┘  └──────┬───────┘ │           │
│  └─────────────────────────────────────────────┼─────────┘           │
│                                                 │                     │
│                                                 v                     │
│  ┌─────────────────────────────────────────────────────┐           │
│  │              Pending Proposals Panel                    │           │
│  │  (owner reviews + approves via dashboard or R7)        │           │
│  └──────────────────────┬──────────────────────────────┘           │
│                         │ approve                                    │
│                         v                                            │
│  ┌─────────────────────────────────────────────────────┐           │
│  │              R5 Execution Engine                       │           │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐ │           │
│  │  │  Broadcast   │  │  Campaign    │  │  ASSET Promo  │ │           │
│  │  │  Executor    │  │  Enroller    │  │  Creator      │ │           │
│  │  │  (broadcast-  │  │  (campaign-  │  │  (asset-      │ │           │
│  │  │  service.ts) │  │  engine.ts)  │  │  promotion-   │ │           │
│  │  │              │  │              │  │  service.ts)  │ │           │
│  │  └──────────────┘  └──────────────┘  └──────────────┘ │           │
│  └─────────────────────────────────────────────────────┘           │
│                                                                      │
│  ┌─────────────────────────────────────────────────────┐           │
│  │              R5 Performance Tracker                    │           │
│  │  (delivery, reads, replies, revenue attribution, ROI)│           │
│  └─────────────────────────────────────────────────────┘           │
│                                                                      │
│  ┌─────────────────────────────────────────────────────┐           │
│  │              R5 Learning Service                       │           │
│  │  (tracks approval rates, personalizes proposals)      │           │
│  └─────────────────────────────────────────────────────┘           │
└─────────────────────────────────────────────────────────────────────┘
```

### 4.2 How R5 accesses the business workspace

R5 accesses the business workspace through 4 channels:

1. **Vertical Dispatchers** (`ai-employee/vertical-dispatchers.ts`):
   - `getUpcomingBookings(tenantId, businessType)` — salon appointments, restaurant reservations, coaching batches.
   - `getStockLevels(tenantId, businessType)` — inventory levels per vertical.
   - `getCustomerFeedback(tenantId, businessType, days)` — salon feedback, restaurant reviews, electronics reviews.
   - `getCustomerLTV(tenantId, businessType, limit)` — customer lifetime value per vertical.
   - `getOrderHistory(tenantId, businessType, days)` — order history per vertical.

2. **Copilot Tool Catalogue** (`copilot/tool-catalogue.ts` + `tool-handlers.ts`):
   - `broadcast.create` / `broadcast.send` — create + send WhatsApp broadcasts.
   - `campaign.create` / `campaign.enroll` / `campaign.pause` — create + manage multi-step campaigns.
   - `asset-promotion.create` / `asset-promotion.list_audiences` — create + manage ASSET promotions.
   - `customer.list` — list customers with filtering by segment, LTV, churn risk.
   - `report.generate` — generate marketing reports.
   - `coaching.publish_leaderboard` — coaching-specific marketing tool.

3. **Shared Context** (`ai-employee-shared-context.ts`):
   - `recordFact(tenantId, key, value, roleId)` — share marketing insights with other AI Employees.
   - `getSentimentTrend(tenantId, customerId?)` — read customer sentiment trends (from R3/R6).
   - `getFact(tenantId, key)` — read shared facts (festival data, stock levels, etc.).

4. **Direct DB Access** (via Prisma):
   - `db.customer` — customer data (lifetimeValue, churnRiskScore, segment, lastVisitAt, totalOrders).
   - `db.segment` + `db.segmentMembership` — audience segments.
   - `db.broadcast` + `db.broadcastRecipient` — broadcast history + performance.
   - `db.campaignSequence` + `db.campaignEnrollment` — campaign history + performance.
   - `db.assetPromotion` — ASSET promotion history.
   - `db.aiActionProposal` — pending + approved + rejected proposals.
   - `db.aiActionLog` — action history (for learning).
   - `db.orderEvent` — sales data (for revenue attribution).
   - `db.inventoryItem` — stock data (for slow-moving detection).

### 4.3 How R5 generates output

R5's output model is **proposal-driven** (not conversation-driven):

1. **Detection**: R5's intelligence engine detects a marketing opportunity (festival, churn, slow stock, etc.).
2. **Proposal generation**: R5 creates an `AiActionProposal` row with:
   - `proposalType`: "broadcast" | "campaign" | "asset-promotion"
   - `title`: human-readable summary (e.g., "Diwali Festival Broadcast: 20% off all sweets")
   - `description`: detailed description with the business rationale
   - `actionData`: JSON with the full proposal payload (broadcast content, campaign steps, audience criteria)
   - `autonomyTier`: 2 (approval_gated — all marketing actions require owner approval)
   - `priority`: "medium" or "high" (festival = high, winback = medium, slow stock = low)
   - `roleId`: "R5"
3. **Owner review**: The owner sees the proposal in:
   - The dashboard's Pending Proposals panel (the existing `approvals-tab.tsx`)
   - R7's "show me proposals" WhatsApp command (R7's `handleProposalReview` handler)
   - R7's daily briefing (which includes pending proposals)
4. **Owner approval**: The owner approves via:
   - The dashboard (click "Approve")
   - R7's WhatsApp command ("approve the Diwali promo")
   - The API route `POST /api/v1/ai-employee/proactive/[id]/approve`
5. **Execution**: On approval, R5's execution engine:
   - For broadcasts: calls `createBroadcast` from `broadcast-service.ts` → `executeBroadcast` sends via WhatsApp.
   - For campaigns: calls `createCampaignSequence` from `campaign-engine.ts` → `enrollCustomer` enrolls the target audience.
   - For ASSET promotions: calls the asset promotion service to create + send the promotion.
6. **Performance tracking**: After execution, R5 tracks performance (delivery, reads, replies, revenue) + updates the proposal's `executionResultJson`.
7. **Learning**: R5's learning service tracks which proposal types the owner approves vs rejects + adjusts future proposal generation.

### 4.4 Technical Stack

| Layer | Technology | Usage |
|---|---|---|
| **Language** | TypeScript 5 | Strict typing throughout |
| **Framework** | Next.js 16 (App Router) | API routes + dashboard components |
| **Database** | Prisma ORM (SQLite) | All data persistence |
| **AI/LLM** | z-ai-web-dev-sdk (Gemini Flash) | Broadcast content generation, campaign planning, opportunity analysis |
| **WhatsApp** | WhatsApp Cloud API | Broadcast delivery |
| **Event Bus** | Node EventEmitter (`ai-employee-event-bus.ts`) | Cross-agent coordination |
| **Cron** | Next.js API routes + external scheduler | Daily tick + event triggers |
| **Dashboard** | React + shadcn/ui + Tailwind CSS 4 | Marketing dashboard tab |
| **A/B Testing** | R1's `ab-testing.ts` (deterministic hash) | Broadcast/campaign variant testing |
| **Customer Intelligence** | `customer-scoring.ts` (440 LOC) | Churn risk, LTV, health scores |
| **Campaign Engine** | `campaign-engine.ts` (863 LOC) | Multi-step campaign creation + enrollment |
| **Campaign Templates** | `campaign-templates.ts` (812 LOC) | Pre-built templates per industry |
| **Festival Calendar** | `kirana-festivals.ts` (180 LOC) | 14 Indian festivals with demand signals |
| **Copilot Loop** | `ai-employee/employee-loop.ts` (287 LOC) | Shared AI Employee execution loop |

---

## 5. Integration Points

### 5.1 Integration with R1 (Receptionist)

| Interaction | Direction | Mechanism |
|---|---|---|
| Customer asks about a promotion | R1 → R5 | R1 detects a promotion-related query → emits `campaign.proposed` event → R5 creates a targeted broadcast |
| Customer opts out of broadcasts | R1 → R5 | R1 detects "stop" / "unsubscribe" → updates `Customer.isOptedIn = false` → R5 excludes from future broadcasts |

### 5.2 Integration with R7 (Personal Assistant)

| Interaction | Direction | Mechanism |
|---|---|---|
| Festival opportunity detected | R7 → R5 | R7's proactive detector emits `festival.upcoming` event → R5 generates a festival campaign proposal |
| Churn risk detected | R7 → R5 | R7's `detectCustomerChurn` emits `churn.risk` event → R5 generates a winback campaign proposal |
| Owner approves proposal via R7 | R7 → R5 | R7's `handleApproveProposalCommand` calls `approveActionProposal` → R5 executes |
| Owner reviews proposals | R7 → R5 | R7's `handleProposalReview` lists R5's pending proposals |
| R5 notifies R7 of new proposal | R5 → R7 | R5 creates proposal → R5 emits `review.draft_ready` event → R7 includes in the next briefing |

### 5.3 Integration with R3 (Customer Service)

| Interaction | Direction | Mechanism |
|---|---|---|
| Sentiment decline | R3 → R5 | R3's sentiment tracker emits `sentiment.trend_down` → R5 pauses active campaigns |
| Complaint themes | R3 → R5 | R3's complaint theme aggregator shares themes via `sharedContext.recordFact` → R5 avoids those themes in broadcasts |

### 5.4 Integration with R6 (Back-Office)

| Interaction | Direction | Mechanism |
|---|---|---|
| Campaign compliance check | R5 → R6 | R5 creates a campaign proposal → R6 checks if the offer complies with pricing/GST regulations |
| Marketing report generation | R5 → R6 | R5 shares campaign performance data → R6 includes in the monthly report |

### 5.5 Integration with the Copilot

R5 runs through the existing `runEmployeeTick` function from `ai-employee/employee-loop.ts`. The loop:
1. Loads the R5 config (persona, tools, autonomy, commandTemplate).
2. Builds the marketing context (from the context builder).
3. Calls the Copilot's planner to generate a marketing plan.
4. Executes the plan via the Copilot's tool executor (with RBAC + budget tracking).
5. Logs the results to `AiActionLog`.

### 5.6 Integration with the Dashboard

R5's proposals surface in:
- The existing **Pending Proposals** panel (`approvals-tab.tsx`) — shows R5's pending `AiActionProposal` rows.
- The new **Marketing** dashboard tab — shows R5's campaigns, broadcasts, performance, ROI.
- The **R7 Assistant** dashboard tab — R7's "show me proposals" handler lists R5's proposals.

---

## 6. Data Models

### 6.1 Existing Models (reused)

| Model | Purpose |
|---|---|
| `Broadcast` | WhatsApp broadcast messages |
| `BroadcastRecipient` | Per-recipient delivery status |
| `CampaignSequence` | Multi-step campaign definitions |
| `CampaignEnrollment` | Customer enrollment in campaigns |
| `Segment` + `SegmentMembership` | Audience segments |
| `AssetPromotion` | ASSET marketplace promotions |
| `AiActionProposal` | R5's marketing proposals |
| `AiActionLog` | R5's action history (for learning + ROI) |
| `Customer` | Customer data (LTV, churn risk, segment) |
| `OrderEvent` | Sales data (for revenue attribution) |
| `InventoryItem` | Stock data (for slow-moving detection) |

### 6.2 New Models

```prisma
// ─── R5 Phase 1A — Marketing Preferences (learning from owner behavior) ──
model R5MarketingPreferences {
  id                  String   @id @default(cuid())
  tenantId            String   @unique
  // Learning-derived preferences
  approvedCampaignTypes String? // JSON: { "festival": 0.8, "winback": 0.3, "cross_sell": 0.6 }
  preferredBroadcastTime String? // "09:00" — best time to send broadcasts
  preferredOfferType  String? // "percentage" | "flat" | "bogo" | "free_shipping"
  preferredTone       String? // "formal" | "casual" | "festive"
  ignoredOpportunities String? // JSON: ["slow_stock", "seasonal_trend"] — opportunities the owner ignores
  lastBroadcastAt     DateTime?
  lastCampaignAt      DateTime?
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
}

// ─── R5 Phase 3 — Campaign Performance Tracking ───────────────────────────
model R5CampaignPerformance {
  id                  String   @id @default(cuid())
  tenantId            String
  campaignSequenceId  String?  // FK to CampaignSequence (null for one-off broadcasts)
  broadcastId         String?  // FK to Broadcast (null for multi-step campaigns)
  proposalId          String?  // FK to AiActionProposal
  // Delivery metrics
  sentCount           Int      @default(0)
  deliveredCount      Int      @default(0)
  failedCount         Int      @default(0)
  readCount           Int      @default(0)
  // Response metrics
  replyCount          Int      @default(0)
  optOutCount         Int      @default(0)
  conversionCount     Int      @default(0) // replies that led to a purchase
  // Revenue attribution
  revenueAttributed   Float    @default(0) // revenue from customers who received this campaign
  // A/B test
  abTestVariant       String? // "A" | "B" | null
  abTestResponseRate  Float? // response rate for this variant
  // ROI
  costPaise           Int      @default(0) // WhatsApp API cost + ASSET promotion cost
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId])
  @@index([campaignSequenceId])
  @@index([broadcastId])
}
```

---

## 7. API Routes

| Route | Method | Purpose |
|---|---|---|
| `/api/v1/r5/proposals` | GET | List R5's pending marketing proposals |
| `/api/v1/r5/proposals/[id]/approve` | POST | Approve a marketing proposal |
| `/api/v1/r5/proposals/[id]/reject` | POST | Reject a marketing proposal |
| `/api/v1/r5/campaigns` | GET | List R5's campaigns (active + completed) |
| `/api/v1/r5/campaigns/[id]/performance` | GET | Get campaign performance metrics |
| `/api/v1/r5/campaigns/[id]/pause` | POST | Pause an active campaign |
| `/api/v1/r5/broadcasts` | GET | List R5's broadcasts |
| `/api/v1/r5/segments` | GET | List auto-segmented customer segments |
| `/api/v1/r5/roi` | GET | Get R5's marketing ROI metrics |
| `/api/v1/r5/dashboard/overview` | GET | Marketing dashboard summary cards |
| `/api/v1/r5/dashboard/proposals` | GET | Paginated pending proposals |
| `/api/v1/r5/dashboard/campaigns` | GET | Paginated active campaigns with performance |
| `/api/v1/r5/dashboard/ab-tests` | GET | A/B test results |

All routes use `getAuthContext` (401 if not authenticated). All data is tenant-scoped.

---

## 8. Cron Endpoints

| Route | Schedule | Purpose |
|---|---|---|
| `/api/v1/cron/r5-daily-tick` | Daily at 9 AM IST | R5's daily marketing intelligence run — detects opportunities, generates proposals, auto-segments customers, computes preferences |
| `/api/v1/cron/r5-campaign-check` | Every 15 min | Checks active campaigns for performance (pause underperforming), processes campaign steps (sends scheduled messages), tracks delivery metrics |
| `/api/v1/cron/r5-performance-sync` | Hourly | Syncs campaign performance metrics (delivery, reads, replies) from WhatsApp API + updates `R5CampaignPerformance` rows |

All cron routes require `?secret=R5_CRON_SECRET` (env var, 401 if missing or wrong).

---

## 9. Dashboard Integration

### 9.1 Marketing Dashboard Tab

New dashboard tab "Marketing" (icon: Megaphone) with 6 sub-tabs:
1. **Overview**: 6 summary cards (Campaigns Active, Broadcasts Sent, Response Rate, Revenue Attributed, ROI, Pending Proposals).
2. **Proposals**: pending marketing proposals — approve/reject with one click.
3. **Active Campaigns**: list of active campaigns with real-time performance metrics.
4. **Audience Segments**: auto-segmented customer lists with member counts.
5. **A/B Tests**: active + completed A/B test results with statistical significance.
6. **ROI**: monthly marketing ROI dashboard (revenue attributed, cost, net ROI, 6-month trend).

### 9.2 Pending Proposals Integration

R5's proposals automatically appear in the existing Pending Proposals panel (`approvals-tab.tsx`) — no change needed. The panel already shows all `AiActionProposal` rows with `status: "pending"`.

---

## 10. ROI Tracking

### 10.1 Per-Campaign ROI

R5 tracks ROI per campaign:
- **Revenue Attributed**: sum of `OrderEvent.totalAmount` for customers who received the campaign + made a purchase within 7 days.
- **Cost**: WhatsApp API cost (₹0.0042 per message) + ASSET promotion cost (from `AssetPromotion.costPaise`) + AI cost (LLM token cost per proposal).
- **Net ROI**: Revenue Attributed - Cost.

### 10.2 Monthly Marketing ROI

R5 computes monthly marketing ROI:
- **Total Revenue Attributed**: sum of all campaign revenue this month.
- **Total Cost**: sum of all WhatsApp + ASSET + AI costs this month.
- **Net ROI**: Total Revenue Attributed - Total Cost.
- **ROI %**: (Net ROI / Total Cost) × 100.
- **Cost per Acquisition**: Total Cost / number of new customers acquired through campaigns.

---

## 11. Success Metrics

| Metric | Target | Measurement |
|---|---|---|
| Proposal approval rate | >40% | approved / (approved + rejected) per month |
| Broadcast response rate | >5% | replies / delivered per broadcast |
| Campaign completion rate | >70% | completed / started per campaign |
| Revenue attributed | >₹10,000/month | sum of revenue from campaign recipients who purchased within 7 days |
| Marketing ROI | >3x | revenue attributed / total cost |
| Time saved | >2 hours/week | estimated hours saved by auto-generating proposals vs manual campaign creation |
| Customer engagement | >15% | (reads + replies) / delivered per broadcast |

---

## 12. Edge Cases

| Edge case | Handling |
|---|---|
| No customers in a segment | Skip the broadcast — log "No customers in segment '{name}'. Broadcast skipped." |
| No sales data for revenue attribution | Show "Revenue attribution requires more sales data" in the ROI dashboard |
| Broadcast fails to deliver (WhatsApp API error) | Retry 3 times, then log the failure + notify the owner via R7 |
| Customer opts out during a campaign | Remove from `CampaignEnrollment` (status = "opted_out") + skip future steps |
| Festival falls on a non-business day | Send the broadcast 1 day earlier |
| A/B test has <100 recipients | Skip the A/B test (not enough data for significance) |
| Campaign has 0 replies after 7 days | Propose pausing + suggest a different approach |
| Owner rejects 5+ proposals of the same type | Suppress that proposal type for 30 days (learning service) |
| Multiple festivals within 7 days | Pick the highest-demand festival (based on `demandSignals` + `historicalSalesMultiplier`) |
| Owner has no WhatsApp | Surface proposals only in the dashboard + send a push notification |

---

## 13. Do Not Rules

1. **Do NOT send broadcasts without owner approval.** All marketing actions are `autonomyTier: 2` (approval_gated). The owner must approve every broadcast, campaign, and promotion before R5 executes.
2. **Do NOT send broadcasts to opted-out customers.** Always check `Customer.isOptedIn` before including a customer in a broadcast.
3. **Do NOT exceed the WhatsApp API rate limit.** Send broadcasts in batches of 100 recipients per minute (the existing `executeBroadcast` handles this).
4. **Do NOT use expensive LLMs for simple broadcasts.** Use Gemini Flash (fast + cheap) for content generation. Only use a more powerful model for complex campaign planning.
5. **Do NOT share customer PII in broadcast content.** Use first names only. Never include phone numbers, addresses, or financial details in broadcast messages.
6. **Do NOT pause campaigns without notifying the owner.** When pausing a campaign due to sentiment decline, send a notification to the owner via R7 or the dashboard.
7. **Do NOT create duplicate proposals.** Before generating a new proposal, check if a similar proposal already exists (same type + same audience + same time window).

---

## 14. Multilingual Support

R5 generates broadcast content in 12 Indian languages + Hinglish:
- Uses the existing `multilingual.ts` module (from R7 Phase 6) for language detection + system prompt suffixes.
- The broadcast content language is determined by:
  1. The recipient's `preferredLanguage` (if set).
  2. The owner's `R7OwnerPreferences.preferredLanguage` (if set).
  3. Auto-detection from the recipient's message history (via `detectLanguage`).
  4. Default: English.

For multi-language broadcasts, R5 generates separate content per language group + sends each group in their preferred language.

---

## 15. Phase Breakdown (Summary)

| Phase | Name | LOC | Tests | Focus |
|---|---|---|---|---|
| 1A | Marketing Intelligence Engine | ~1,200 | ~50 | Context builder, opportunity detector, proposal generator, daily tick cron |
| 1B | Broadcast Generation + Segmentation | ~1,000 | ~40 | AI content generation, auto-segmentation, broadcast execution, performance tracking |
| 2 | Campaign Planning + Multi-Step Drip | ~1,200 | ~50 | Campaign proposal generator, enrollment engine, campaign templates, performance tracker |
| 3 | Proactive Detection + Orchestration | ~1,000 | ~40 | 8 opportunity detectors, event bus integration, cross-agent coordination |
| 4 | ASSET Promotions + A/B Testing | ~800 | ~30 | ASSET promotion proposals, A/B test framework, audience targeting |
| 5 | Analytics + ROI + Optimization | ~1,000 | ~40 | Marketing ROI dashboard, A/B test analyzer, learning service, sentiment monitor |
| 6 | Dashboard + Multilingual + Edge Cases | ~1,200 | ~50 | Marketing dashboard tab, 12-language support, edge case handling |

**Total: ~7,400 LOC, ~300 test assertions, 6 phases.**

---

**END OF PRD**
