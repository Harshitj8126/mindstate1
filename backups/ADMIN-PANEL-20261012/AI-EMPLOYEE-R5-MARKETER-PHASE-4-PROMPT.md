# R5 Marketer — Phase 4 Implementation Prompt
## ASSET Promotions + A/B Testing

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R5-MARKETER-PRD.md` — read sections 3.5 (ASSET Promotion Management), 3.2 (A/B tested broadcasts).
> **Previous phases:** Phase 1A-1B built intelligence + broadcasts. Phase 2 built campaigns. Phase 3 built event bus integration.
> **Estimated effort:** 2 weeks, ~800 LOC, ~30 test assertions.
> **Goal:** After this phase, R5 can create paid ASSET marketplace promotions (footfall, listing spotlight, event) and run A/B tests on broadcast content (subject lines, offer types, send times).

---

## MISSION

Phase 1B-2 gave R5 the ability to generate WhatsApp broadcasts + multi-step campaigns. But R5 also needs to manage **paid promotions** on the ASSET consumer marketplace — these are the ads that appear in the consumer-facing storefront app. Additionally, R5 needs an **A/B testing framework** to systematically test which marketing messages work best.

---

## STEP 1 — ASSET Promotion Proposal Generator (`src/lib/r5-marketer/asset-promotion-generator.ts`)

### 1.1 `generateAssetPromotionProposal(tenantId, opportunity): Promise<AiActionProposal>`

Creates an `AiActionProposal` with `proposalType: "asset-promotion"` for ASSET marketplace promotions:

1. Determine the promotion objective: `footfall` (visit store), `listing_spotlight` (spotlight a product), `event` (event promotion).
2. Determine the audience type: `followers` (store followers), `past_inquirers` (customers who inquired but didn't buy), `combined`, `targeted` (specific criteria).
3. Generate the promotion title + body using the LLM (same `simpleChat` pattern as broadcast generation).
4. Estimate the cost using `calculatePromoCost` from `asset-promotion-pricing.ts`.
5. Check the wallet balance using `getWalletBalance` from `asset-promotion-wallet.ts`.
6. Create the proposal.

The proposal's `actionData`:
```json
{
  "source": "r5_marketer",
  "objective": "footfall",
  "audienceType": "followers",
  "audienceSize": 250,
  "title": "Diwali Special at Sharma Kirana!",
  "body": "🪔 Visit Sharma Kirana this Diwali for 20% off all sweets + free home delivery!",
  "ctaType": "visit_storefront",
  "ctaUrl": "https://asset.app/store/sharma-kirana",
  "costPaise": 50000,
  "walletBalancePaise": 200000
}
```

---

## STEP 2 — ASSET Promotion Executor (`src/lib/r5-marketer/asset-promotion-executor.ts`)

### 2.1 `executeApprovedAssetPromotion(tenantId, proposalId): Promise<{ promotionId: string }>`

Called when the owner approves an ASSET promotion proposal:
1. Load the proposal.
2. Parse `actionData`.
3. Call the existing asset promotion creation flow (from `asset-promotion-service.ts`):
   - `getTargetedAudience` — resolve the audience.
   - `autoScanPromotion` — moderation check.
   - Create the `AssetPromotion` row.
   - Debit the wallet (from `asset-promotion-wallet.ts`).
4. Update the proposal: `status = "executed"`.
5. Create an `R5CampaignPerformance` row.
6. Track the promotion ID for performance tracking.

---

## STEP 3 — A/B Testing Framework (`src/lib/r5-marketer/ab-testing.ts`)

### 3.1 `generateABTestVariants(tenantId, opportunity): Promise<{ variantA: string; variantB: string; testDimension: string }>`

Generates 2 variants of a broadcast for A/B testing:

| Test dimension | Variant A | Variant B |
|---|---|---|
| Subject line (festival) | "🎉 Diwali Special: 20% off!" | "🪔 Diwali Offer: Flat ₹100 off!" |
| Offer type | Percentage discount (20% off) | Flat discount (₹100 off) |
| Send time | 9 AM IST | 6 PM IST |
| CTA | "Reply YES to claim" | "Visit us today!" |
| Tone | Formal ("Dear customer") | Casual ("Hi {name}!") |

Uses `getVariant(tenantId, "broadcast_format_v1", customerId)` from R1's `ab-testing.ts` to deterministically assign each customer to variant A or B.

### 3.2 `executeABTestBroadcast(tenantId, proposalId): Promise<{ broadcastAId: string; broadcastBId: string }>`

On approval of an A/B test proposal:
1. Split the audience 50/50 (deterministic hash-based assignment).
2. Create 2 broadcasts (A + B) with the respective content.
3. Execute both broadcasts.
4. Track performance per variant in `R5CampaignPerformance.abTestVariant`.

### 3.3 `getABTestResults(tenantId, broadcastAId, broadcastBId): Promise<{ variantA: { responseRate: number; conversionRate: number }; variantB: { responseRate: number; conversionRate: number }; winner: "A" | "B" | "tie" }>`

Compares the performance of variant A vs B:
- Response rate: replies / delivered.
- Conversion rate: purchases / delivered.
- Winner: the variant with the higher conversion rate (if the difference is >2 percentage points; otherwise "tie").

---

## STEP 4 — Tests

Create `tests/r5-phase-4.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | generateAssetPromotionProposal creates a proposal | 3 |
| 2 | generateAssetPromotionProposal estimates cost | 2 |
| 3 | generateAssetPromotionProposal checks wallet balance | 2 |
| 4 | executeApprovedAssetPromotion creates an AssetPromotion | 3 |
| 5 | executeApprovedAssetPromotion debits the wallet | 2 |
| 6 | generateABTestVariants produces 2 different variants | 3 |
| 7 | executeABTestBroadcast creates 2 broadcasts | 3 |
| 8 | executeABTestBroadcast splits audience 50/50 | 2 |
| 9 | getABTestResults identifies the winner | 3 |
| 10 | A/B test assignment is deterministic (same customer gets same variant) | 2 |
| 11 | All source files exist + exports | 10 |

Total: ~30 assertions.

---

## CRITICAL — Do Not

1. **Do NOT create ASSET promotions without wallet balance.** Always check `getWalletBalance` before creating a promotion proposal.
2. **Do NOT run A/B tests with <100 recipients.** Not enough data for statistical significance.
3. **Do NOT run more than 1 A/B test per day per tenant.** Too many tests confuse the results.
4. **Do NOT use expensive LLMs for ASSET promotion content.** Use Gemini Flash.
5. **Do NOT create duplicate ASSET promotions.** Check if a similar promotion (same objective + same audience + within 7 days) already exists.

---

## NEXT PHASE HANDOFF

Phase 5 (Analytics + ROI + Optimization) depends on:
- A/B test framework (Phase 4) — to analyze A/B test results
- ASSET promotion executor (Phase 4) — to track ASSET promotion performance
- Performance tracker (Phase 1B/2) — the base performance tracking

---

**END OF PHASE 4 PROMPT**
