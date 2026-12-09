# R5 Marketer — Phase 2 Implementation Prompt
## Campaign Planning + Multi-Step Drip

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R5-MARKETER-PRD.md` — read section 3.3 (Multi-Step Campaign Planning).
> **Previous phases:** Phase 1A built the intelligence engine (context, detectors, proposals, cron). Phase 1B built broadcast generation + segmentation + execution + tracking.
> **Estimated effort:** 2-3 weeks, ~1,200 LOC, ~50 test assertions.
> **Goal:** After this phase, R5 can plan multi-step campaigns (festival drips, winback sequences, birthday campaigns), propose them via AiActionProposal, enroll customers on approval, and track per-step performance.

---

## MISSION

Phase 1B gave R5 the ability to generate + execute one-off broadcasts. But the most powerful marketing tool is the **multi-step campaign** — a sequence of messages sent over days or weeks (e.g., "Diwali 7-day drip": Day 1 teaser, Day 3 offer, Day 5 reminder, Day 7 last chance). This phase builds the campaign planning + enrollment + performance tracking layer on top of the existing `campaign-engine.ts` (863 LOC) + `campaign-templates.ts` (812 LOC).

---

## STEP 1 — Campaign Proposal Generator (`src/lib/r5-marketer/campaign-proposal-generator.ts`)

### 1.1 `generateCampaignProposal(tenantId, opportunity): Promise<AiActionProposal>`

Converts a campaign-type opportunity into a proposal with the full campaign sequence:

1. For `churn_winback` opportunities → use the "Winback 30/60/90" template from `campaign-templates.ts`.
2. For `festival` opportunities → use the "Festival Drip" template + customize with the festival name + offer.
3. For `cross_sell` opportunities → use the "Cross-Sell Nudge" template.
4. For custom opportunities → use the LLM to generate a campaign sequence (uses `simpleChat` with a campaign-planning prompt).

The proposal's `actionData` JSON contains:
```json
{
  "source": "r5_marketer",
  "opportunityType": "festival",
  "campaignName": "Diwali 7-Day Drip",
  "templateId": "festival_drip",
  "steps": [
    { "stepNumber": 1, "delayHours": 0, "messageTemplate": "🎉 Diwali is coming! Stay tuned for a special offer from {businessName}...", "channel": "whatsapp" },
    { "stepNumber": 2, "delayHours": 48, "messageTemplate": "🪔 Diwali Special: 20% off all sweets at {businessName}! Reply YES to order.", "channel": "whatsapp" },
    { "stepNumber": 3, "delayHours": 96, "messageTemplate": "⏰ Only 2 days left for the Diwali offer! Don't miss out.", "channel": "whatsapp" },
    { "stepNumber": 4, "delayHours": 144, "messageTemplate": "Last chance! 🪔 Diwali offer ends today. Reply YES to claim.", "channel": "whatsapp" }
  ],
  "audienceType": "segment",
  "audienceFilter": { "segment": "vip" },
  "estimatedReach": 150
}
```

### 1.2 Template customization

Uses the existing `CAMPAIGN_TEMPLATES` from `campaign-templates.ts` (812 LOC). The templates are per-industry (Diwali drip, winback, birthday, new customer welcome, reorder nudge). R5 customizes the templates by:
- Replacing `{businessName}` with the actual business name.
- Replacing `{festivalName}` with the detected festival.
- Replacing `{offer}` with the AI-generated offer (from Phase 1B's `generateBroadcastContent`).
- Adjusting the `delayHours` per step based on the opportunity (festival = 7-day drip, winback = 30/60/90 days).

---

## STEP 2 — Campaign Execution Flow (`src/lib/r5-marketer/campaign-executor.ts`)

### 2.1 `executeApprovedCampaign(tenantId, proposalId): Promise<{ campaignSequenceId: string; enrolledCount: number }>`

Called when the owner approves a campaign proposal:

1. Load the `AiActionProposal` row.
2. Parse `actionData` (the campaign steps + audience).
3. Call `createCampaignSequence(tenantId, { name, description, steps, status: "active" })` from `campaign-engine.ts`.
4. Find the target audience (by segment membership or criteria).
5. For each customer, call `enrollCustomer(tenantId, { campaignSequenceId, customerId, customerPhone, customerName })` from `campaign-engine.ts`.
6. Update the proposal: `status = "executed"`, `executedAt = now()`, `executionResultJson = { campaignSequenceId, enrolledCount }`.
7. Create an `R5CampaignPerformance` row.
8. Update `R5MarketingPreferences.lastCampaignAt = now()`.

### 2.2 Integration with the existing campaign engine

The existing `campaign-engine.ts` already has:
- `createCampaignSequence` — creates the campaign.
- `enrollCustomer` — enrolls a customer.
- `processCampaignStep` — processes the next step for each enrollment (sends the WhatsApp message).

R5's campaign executor calls these functions on approval + the existing `r5-campaign-check` cron calls `processCampaignStep` for each due enrollment.

---

## STEP 3 — Campaign Performance Tracker

### 3.1 `trackCampaignPerformance(campaignSequenceId): Promise<R5CampaignPerformance>`

Tracks performance per campaign step:
- For each `CampaignEnrollment` in the campaign:
  - Query `Message` for delivery + read + reply status per step.
  - Query `OrderEvent` for purchases from enrolled customers within 7 days of each step.
- Aggregate per-campaign metrics: total sent, total delivered, total read, total reply, total conversion, total revenue attributed.
- Update the `R5CampaignPerformance` row.

### 3.2 `getCampaignROI(campaignSequenceId): Promise<{ revenue: number; cost: number; roi: number }>`

Computes the ROI for a campaign:
- Revenue: sum of all purchases from enrolled customers within 7 days of any step.
- Cost: WhatsApp API cost (total messages sent) + AI cost (from `AiActionLog`).
- ROI: (Revenue - Cost) / Cost × 100.

---

## STEP 4 — Campaign Check Cron (`src/app/api/v1/cron/r5-campaign-check/route.ts`)

```
GET/POST /api/v1/cron/r5-campaign-check?secret=R5_CRON_SECRET
```

Runs every 15 minutes. For each tenant with R5 active:
1. Find all active campaigns (`CampaignSequence.status = "active"`).
2. For each enrollment in each campaign, check if the next step is due (`lastStepAt + delayHours < now()`).
3. Call `processCampaignStep` from `campaign-engine.ts` to send the due step.
4. Track performance (delivery, reads, replies).
5. If a campaign has <2% response rate after all steps, propose pausing (via a new `AiActionProposal` with `proposalType: "campaign_pause"`).

---

## STEP 5 — Tests

Create `tests/r5-phase-2.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | generateCampaignProposal creates a proposal with campaign steps | 4 |
| 2 | generateCampaignProposal uses the festival template | 2 |
| 3 | generateCampaignProposal uses the winback template | 2 |
| 4 | generateCampaignProposal customizes with businessName | 2 |
| 5 | executeApprovedCampaign creates a CampaignSequence | 3 |
| 6 | executeApprovedCampaign enrolls customers | 3 |
| 7 | executeApprovedCampaign updates proposal status | 2 |
| 8 | trackCampaignPerformance tracks per-step delivery | 3 |
| 9 | trackCampaignPerformance computes revenue attribution | 2 |
| 10 | getCampaignROI computes revenue + cost + ROI | 3 |
| 11 | Campaign check cron requires R5_CRON_SECRET | 2 |
| 12 | Campaign check cron processes due steps | 3 |
| 13 | Campaign check cron proposes pausing underperforming campaigns | 2 |
| 14 | All source files exist + exports | 10 |

Total: ~50 assertions.

---

## CRITICAL — Do Not

1. **Do NOT auto-start campaigns without owner approval.** All campaigns are `autonomyTier: 2`.
2. **Do NOT enroll opted-out customers.** Check `Customer.isOptedIn` before enrolling.
3. **Do NOT send campaign steps outside business hours** (9 AM - 9 PM IST) unless the campaign is a time-sensitive festival drip.
4. **Do NOT exceed the WhatsApp rate limit.** The existing `campaign-engine.ts` handles batching.
5. **Do NOT create duplicate campaigns.** Check if a similar campaign (same template + same audience + within 30 days) already exists.

---

## NEXT PHASE HANDOFF

Phase 3 (Proactive Detection + Orchestration) depends on:
- Campaign proposal generator (Phase 2) — to create campaign proposals
- Campaign executor (Phase 2) — to execute approved campaigns
- Campaign performance tracker (Phase 2) — to track campaign results

---

**END OF PHASE 2 PROMPT**
