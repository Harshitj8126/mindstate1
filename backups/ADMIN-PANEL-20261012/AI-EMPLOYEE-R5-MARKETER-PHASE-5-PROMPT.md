# R5 Marketer — Phase 5 Implementation Prompt
## Analytics + ROI + Optimization

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R5-MARKETER-PRD.md` — read sections 3.6 (Campaign Performance Tracking), 10 (ROI Tracking), 11 (Success Metrics).
> **Previous phases:** Phase 1A-1B built intelligence + broadcasts. Phase 2 built campaigns. Phase 3 built event bus. Phase 4 built ASSET promotions + A/B testing.
> **Estimated effort:** 2 weeks, ~1,000 LOC, ~40 test assertions.
> **Goal:** After this phase, R5 has a marketing ROI service, an A/B test results analyzer, a learning service (tracks owner approval patterns), and a sentiment monitor — all feeding into the dashboard.

---

## MISSION

Phase 1-4 gave R5 the ability to detect opportunities, generate content, plan campaigns, create ASSET promotions, and run A/B tests. But R5 doesn't yet **learn from results** — it doesn't track which campaigns worked, which A/B test variant won, which proposal types the owner approves vs rejects, or whether customer sentiment is improving. This phase adds the analytics + learning layer that makes R5 smarter over time.

---

## STEP 1 — Marketing ROI Service (`src/lib/r5-marketer/roi-service.ts`)

### 1.1 `getR5MonthlyROI(tenantId, month?): Promise<R5MarketingROI>`

```typescript
export interface R5MarketingROI {
  month: string
  totalReach: number          // total customers targeted
  totalSent: number           // total messages sent
  totalDelivered: number
  totalRead: number
  totalReply: number
  totalConversion: number     // purchases within 7 days of receiving a campaign
  revenueAttributed: number   // revenue from converted customers
  totalCost: number           // WhatsApp API cost + ASSET promotion cost + AI cost
  netROI: number              // revenueAttributed - totalCost
  roiPercentage: number      // (netROI / totalCost) × 100
  costPerAcquisition: number  // totalCost / newCustomersAcquired
  campaignCount: number
  broadcastCount: number
  assetPromotionCount: number
}
```

Computed from `R5CampaignPerformance` rows + `AiActionLog` (for AI cost) + `OrderEvent` (for revenue attribution) + `BroadcastRecipient` (for delivery metrics).

### 1.2 `getR5ROITrend(tenantId, months = 6): Promise<R5MarketingROI[]>`

Returns the last 6 months of marketing ROI for the dashboard's ROI chart.

---

## STEP 2 — A/B Test Results Analyzer (`src/lib/r5-marketer/ab-test-analyzer.ts`)

### 2.1 `analyzeABTestResults(tenantId, days = 30): Promise<ABTestSummary>`

```typescript
export interface ABTestSummary {
  totalTests: number
  winningVariants: { variantA: number; variantB: number; tie: number }
  bestPerformingDimension: { dimension: string; improvementPct: number }
  insights: string[]  // e.g., "Percentage discounts outperform flat discounts by 15%"
}
```

Analyzes all A/B tests in the last 30 days:
- For each test, compares variant A vs B response + conversion rates.
- Aggregates by test dimension (subject line, offer type, send time, CTA, tone).
- Identifies the best-performing dimension + generates insights.

### 2.2 `applyABTestInsights(tenantId, insights): Promise<void>`

Updates `R5MarketingPreferences` with the A/B test insights:
- If "percentage discounts" outperform "flat discounts" → set `preferredOfferType: "percentage"`.
- If "casual tone" outperforms "formal tone" → set `preferredTone: "casal"`.
- If "6 PM" outperforms "9 AM" → set `preferredBroadcastTime: "18:00"`.

---

## STEP 3 — R5 Learning Service (`src/lib/r5-marketer/learning-service.ts`)

### 3.1 `trackProposalOutcome(tenantId, proposalId, outcome): Promise<void>`

Records whether a proposal was approved or rejected:
- `outcome: "approved" | "rejected"`
- Writes to `AiActionLog` with `actionType: "proposal_approved"` or `"proposal_rejected"`, `itemType: proposalType`, `actionId: opportunityType`.

### 3.2 `computeR5Preferences(tenantId): Promise<void>`

Analyzes the last 30 days of proposal outcomes:
- Approval rate per opportunity type: `approved / (approved + rejected)`.
- If an opportunity type has <10% approval rate over 5+ occurrences → add to `ignoredOpportunities` (suppress for 30 days).
- If an opportunity type has >80% approval rate → it's a "preferred" type (prioritize in the daily tick).
- Store in `R5MarketingPreferences.approvedCampaignTypes` as JSON.

### 3.3 `shouldSuppressOpportunity(tenantId, opportunityType): Promise<boolean>`

Returns true if the opportunity type is in `ignoredOpportunities` or has <10% approval rate. Called by the opportunity detector before generating a proposal.

---

## STEP 4 — Sentiment Monitor (`src/lib/r5-marketer/sentiment-monitor.ts`)

### 4.1 `checkSentimentTrend(tenantId): Promise<{ avgSentiment: number; trend: "up" | "down" | "stable"; shouldPauseCampaigns: boolean }>`

Loads the customer sentiment trend from the shared context (`sharedContext.getSentimentTrend`):
- If `avgSentiment < -0.2` → `shouldPauseCampaigns: true`.
- If `trend === "down"` → `shouldPauseCampaigns: true`.
- Called by the daily tick cron before opportunity detection.

### 4.2 `pauseActiveCampaigns(tenantId): Promise<{ paused: number }>`

Pauses all active `CampaignSequence` rows (sets `status: "paused"`) + notifies the owner via `review.draft_ready` event.

---

## STEP 5 — Wire into the Daily Tick

Update Phase 1A's `r5-daily-tick` cron to also:
1. `computeR5Preferences(tenantId)` — before opportunity detection.
2. `checkSentimentTrend(tenantId)` — before opportunity detection. If `shouldPauseCampaigns` → call `pauseActiveCampaigns`.
3. For each opportunity, check `shouldSuppressOpportunity(tenantId, opportunity.type)` — skip if suppressed.

---

## STEP 6 — Tests

Create `tests/r5-phase-5.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | getR5MonthlyROI computes all metrics | 5 |
| 2 | getR5MonthlyROI computes ROI correctly | 3 |
| 3 | getR5ROITrend returns 6 months | 2 |
| 4 | analyzeABTestResults identifies the winner | 3 |
| 5 | analyzeABTestResults generates insights | 2 |
| 6 | applyABTestInsights updates preferences | 2 |
| 7 | trackProposalOutcome writes AiActionLog | 2 |
| 8 | computeR5Preferences computes approval rates | 3 |
| 9 | computeR5Preferences suppresses low-approval types | 2 |
| 10 | shouldSuppressOpportunity returns true for ignored types | 2 |
| 11 | checkSentimentTrend detects decline | 2 |
| 12 | pauseActiveCampaigns pauses + notifies | 3 |
| 13 | Daily tick calls computeR5Preferences | 2 |
| 14 | Daily tick checks sentiment before detection | 2 |
| 15 | All source files exist + exports | 10 |

Total: ~40 assertions.

---

## CRITICAL — Do Not

1. **Do NOT suppress opportunity types with <5 occurrences.** Need enough data to make a suppression decision.
2. **Do NOT compute ROI with estimated revenue.** Use actual `OrderEvent` data (purchases from campaign recipients within 7 days). If no data, show "Not yet available."
3. **Do NOT apply A/B test insights with <3 tests.** Need enough tests for the insight to be statistically meaningful.
4. **Do NOT pause campaigns without the owner's knowledge.** Always notify via `review.draft_ready` event.

---

## NEXT PHASE HANDOFF

Phase 6 (Dashboard + Multilingual + Edge Cases) depends on:
- ROI service (Phase 5) — for the dashboard's ROI sub-tab
- A/B test analyzer (Phase 5) — for the dashboard's A/B Tests sub-tab
- Learning service (Phase 5) — for the dashboard's preferences display
- Sentiment monitor (Phase 5) — for the dashboard's sentiment indicator

---

**END OF PHASE 5 PROMPT**
