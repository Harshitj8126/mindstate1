# R5 Marketer — Phase 1B Implementation Prompt
## Broadcast Generation + Audience Segmentation

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R5-MARKETER-PRD.md` — read sections 3.2 (AI Broadcast Content Generation), 3.4 (Audience Segmentation), 3.6 (Campaign Performance Tracking).
> **Previous phase:** Phase 1A built the marketing intelligence engine (context builder, 8 opportunity detectors, proposal generator, daily tick cron). This phase adds AI content generation + audience segmentation + broadcast execution.
> **Estimated effort:** 2 weeks, ~1,000 LOC, ~40 test assertions.
> **Goal:** After this phase, R5 can generate WhatsApp broadcast content in 12 Indian languages using the LLM, auto-segment the customer base, and execute broadcasts on owner approval (with performance tracking).

---

## MISSION

Phase 1A gave R5 the ability to detect opportunities and create proposals. But the proposals contain only the *business rationale* — not the actual broadcast content. This phase adds:
1. **AI broadcast content generation** — uses Gemini Flash to generate compelling WhatsApp messages in 12 Indian languages.
2. **Auto-segmentation** — automatically creates/updates customer segments based on LTV, churn risk, purchase history, demographics.
3. **Broadcast execution** — on owner approval, creates the broadcast via `broadcast-service.ts` + sends it via WhatsApp.
4. **Performance tracking** — tracks delivery, reads, replies for each broadcast.

---

## STEP 1 — AI Broadcast Content Generator (`src/lib/r5-marketer/broadcast-generator.ts`)

### 1.1 `generateBroadcastContent(tenantId, opportunity): Promise<{ content: string; variantB?: string }>`

Uses `simpleChat` to generate WhatsApp broadcast content:
- System prompt: "You are a marketing copywriter for a {businessType} business in India. Write a compelling WhatsApp broadcast message. Use ₹ for amounts. Keep it under 500 characters. Include a clear CTA. Use emojis."
- User prompt: includes the opportunity details (festival name, offer, target audience, estimated reach).
- Language: uses `getBriefingLanguage(tenantId)` from R7's multilingual module (reads `R7OwnerPreferences.preferredLanguage`).
- Generates 2 variants (A + B) for A/B testing when the opportunity type is "festival" or "cross_sell".

### 1.2 Per-opportunity content templates

| Opportunity | Content template |
|---|---|
| Festival | "🎉 {FestivalName} Special at {businessName}! {offer} Valid till {date}. Reply YES to claim! 🙏" |
| Churn winback | "Hi {name}, we miss you at {businessName}! Here's {offer} just for you. Reply YES to claim. 🙏" |
| Slow stock | "🏷️ Clearance Sale at {businessName}! {product} now {discount}% off — only {stock} left! First come first serve. 🛒" |
| Cross-sell | "Hi {name}, based on your purchase of {productA}, you might like {productB}! Here's {offer}. Reply YES to order. 🎁" |
| Upsell | "Hi {name}, as a valued customer, enjoy {offer} on your next purchase at {businessName}. Reply YES to claim. ✨" |
| Seasonal | "🍂 {season} is here! {product} now {offer} at {businessName}. Limited stock. Visit us today! 🌟" |

The LLM fills in the placeholders + adds creative flair.

---

## STEP 2 — Auto-Segmentation Engine (`src/lib/r5-marketer/auto-segmentation.ts`)

### 2.1 `autoSegmentCustomers(tenantId): Promise<{ created: number; updated: number }>`

Creates/updates auto-computed segments:

| Segment | Criteria | isAuto |
|---|---|---|
| VIP | `lifetimeValue > ₹50,000` + `totalOrders > 20` | true |
| Regular | `lifetimeValue > ₹5,000` + `totalOrders > 5` | true |
| At-Risk | `churnRiskScore > 70` | true |
| Churned | `lastVisitAt > 90 days ago` + `totalOrders > 0` | true |
| New | `createdAt < 30 days ago` | true |
| High-LTV | `lifetimeValue > ₹25,000` | true |
| Low-Engagement | `lastVisitAt > 45 days` + `churnRiskScore > 50` | true |

For each segment:
1. Find or create the `Segment` row (`isAuto: true`).
2. Compute the member list (`db.customer.findMany` with the segment criteria).
3. Update `SegmentMembership` (remove old members, add new members).
4. Update `Segment.memberCount`.

Called by the daily tick cron (Phase 1A's `r5-daily-tick`) before opportunity detection.

---

## STEP 3 — Broadcast Execution Flow (`src/lib/r5-marketer/broadcast-executor.ts`)

### 3.1 `executeApprovedProposal(tenantId, proposalId): Promise<{ sent: boolean; broadcastId?: string }>`

Called when the owner approves a broadcast proposal (via the dashboard's "Approve" button or R7's "approve the promo" command):

1. Load the `AiActionProposal` row.
2. Parse `actionData` JSON (contains the broadcast content, audience type, audience filter).
3. Call `generateBroadcastContent` (if the content wasn't pre-generated in the proposal — Phase 1A stores the rationale, Phase 1B generates the content).
4. Call `createBroadcast(tenantId, { name, message, audienceType, audienceFilter, aiGenerated: true })` from `broadcast-service.ts`.
5. Call `executeBroadcast(broadcastId)` from `broadcast-service.ts`.
6. Update the proposal: `status = "executed"`, `executedAt = now()`, `executionResultJson = { broadcastId, sent, failed, total }`.
7. Create an `R5CampaignPerformance` row (for tracking).
8. Update `R5MarketingPreferences.lastBroadcastAt = now()`.

### 3.2 Integration with the existing approval flow

The existing `approveActionProposal` function (from `ai-employee-proactive-service.ts`) handles the approval. On approval, it checks the `proposalType`:
- `"broadcast"` → calls `executeApprovedProposal` from `broadcast-executor.ts`.
- `"campaign"` → calls the campaign executor (Phase 2).
- `"asset-promotion"` → calls the ASSET promotion executor (Phase 4).

---

## STEP 4 — Performance Tracker (`src/lib/r5-marketer/performance-tracker.ts`)

### 4.1 `trackBroadcastPerformance(broadcastId): Promise<R5CampaignPerformance>`

Updates the `R5CampaignPerformance` row for a broadcast:
- Queries `BroadcastRecipient` for delivery metrics (sent, delivered, failed, read).
- Queries `Message` for reply metrics (replies from broadcast recipients).
- Queries `OrderEvent` for conversion metrics (purchases from broadcast recipients within 7 days).
- Updates the `R5CampaignPerformance` row.
- Returns the performance metrics.

### 4.2 `getBroadcastROI(broadcastId): Promise<{ revenue: number; cost: number; roi: number }>`

Computes the ROI for a single broadcast:
- Revenue: sum of `OrderEvent.totalAmount` for customers who received the broadcast + purchased within 7 days.
- Cost: WhatsApp API cost (₹0.0042 per message × sentCount) + AI cost (from `AiActionLog.metadata.aiCost`).
- ROI: (Revenue - Cost) / Cost × 100.

---

## STEP 5 — Wire into the Daily Tick

Update Phase 1A's `r5-daily-tick` cron to also call:
1. `autoSegmentCustomers(tenantId)` — before opportunity detection.
2. For each opportunity, call `generateBroadcastContent` + store the content in the proposal's `actionData`.

---

## STEP 6 — Tests

Create `tests/r5-phase-1b.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | generateBroadcastContent produces a string < 500 chars | 3 |
| 2 | generateBroadcastContent uses the owner's preferred language | 2 |
| 3 | generateBroadcastContent generates 2 variants for festival | 2 |
| 4 | autoSegmentCustomers creates VIP segment | 3 |
| 5 | autoSegmentCustomers creates At-Risk segment | 2 |
| 6 | autoSegmentCustomers updates member counts | 2 |
| 7 | executeApprovedProposal creates a Broadcast | 3 |
| 8 | executeApprovedProposal calls executeBroadcast | 2 |
| 9 | executeApprovedProposal updates proposal status to executed | 2 |
| 10 | trackBroadcastPerformance updates delivery metrics | 3 |
| 11 | trackBroadcastPerformance computes conversion count | 2 |
| 12 | getBroadcastROI computes revenue + cost + ROI | 3 |
| 13 | Daily tick calls autoSegmentCustomers | 2 |
| 14 | Daily tick generates content for each proposal | 2 |
| 15 | All source files exist + exports | 10 |

Total: ~40 assertions.

---

## CRITICAL — Do Not

1. **Do NOT generate broadcast content without checking the owner's preferred language.** Use `getBriefingLanguage(tenantId)` from R7's multilingual module.
2. **Do NOT send broadcasts to opted-out customers.** Always filter `Customer.isOptedIn = true` in the audience.
3. **Do NOT generate more than 500 characters.** WhatsApp broadcast limit is 1024 chars, but R5 keeps it under 500 for readability.
4. **Do NOT use expensive LLMs for simple broadcasts.** Use Gemini Flash via `simpleChat`.
5. **Do NOT include customer phone numbers or PII in broadcast content.** Use first names only.

---

## NEXT PHASE HANDOFF

Phase 2 (Campaign Planning + Multi-Step Drip) depends on:
- Broadcast executor (Phase 1B) — the execution flow
- Performance tracker (Phase 1B) — the performance tracking infrastructure
- Auto-segmentation (Phase 1B) — the audience segments for campaign enrollment

---

**END OF PHASE 1B PROMPT**
