# R5 Marketer — Phase 6 Implementation Prompt
## Dashboard + Multilingual + Edge Cases

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R5-MARKETER-PRD.md` — read sections 3.8 (Marketing ROI Dashboard), 9 (Dashboard Integration), 12 (Edge Cases), 14 (Multilingual Support).
> **Previous phases:** Phase 1A-1B built intelligence + broadcasts. Phase 2 built campaigns. Phase 3 built event bus. Phase 4 built ASSET promotions + A/B testing. Phase 5 built analytics + ROI + learning.
> **Estimated effort:** 2-3 weeks, ~1,200 LOC, ~50 test assertions.
> **Goal:** After this phase, R5 has a complete dashboard tab with 6 sub-tabs (Overview, Proposals, Active Campaigns, Audience Segments, A/B Tests, ROI), 12 Indian language support for broadcast content, and all 10 edge cases handled. R5 is complete.

---

## MISSION

Phase 1-5 gave R5 the full marketing intelligence + execution + analytics stack. But the owner can't see R5's work — there's no dashboard surface. This phase builds the Marketing dashboard tab (visible to all business types), adds multilingual support for broadcast content generation (12 Indian languages), and handles all 10 edge cases from the PRD §12.

---

## STEP 1 — Marketing Dashboard Tab (`src/components/dashboard/tabs/r5-marketing-tab.tsx`)

New dashboard tab "Marketing" (icon: Megaphone) with 6 sub-tabs:

### 1.1 Overview
6 summary cards:
- Campaigns Active — count of `CampaignSequence` with `status: "active"`.
- Broadcasts Sent (month) — count of `Broadcast` with `status: "sent"` this month.
- Response Rate — average reply rate across all broadcasts this month.
- Revenue Attributed — from `R5CampaignPerformance.revenueAttributed` this month.
- ROI — `getR5MonthlyROI().roiPercentage`.
- Pending Proposals — count of `AiActionProposal` with `roleId: "R5"` + `status: "pending"`.

### 1.2 Proposals
- List of pending R5 proposals (broadcasts, campaigns, promotions).
- Each row: title, description, estimated reach, estimated revenue, priority.
- "Approve" + "Reject" buttons (call the existing `POST /api/v1/r5/proposals/[id]/approve` and `reject` routes).

### 1.3 Active Campaigns
- List of active campaigns with real-time performance: enrolled count, steps sent, response rate, revenue attributed.
- "Pause" button for each campaign (calls `POST /api/v1/r5/campaigns/[id]/pause`).

### 1.4 Audience Segments
- List of auto-segmented customer lists: segment name, member count, criteria.
- Click a segment → expand to show the member list (paginated).

### 1.5 A/B Tests
- List of active + completed A/B tests.
- Each test: variant A content, variant B content, variant A response rate, variant B response rate, winner.
- "Apply Insights" button (calls the `applyABTestInsights` function).

### 1.6 ROI
- Monthly marketing ROI: net ROI (large number), revenue attributed, total cost, ROI %, cost per acquisition.
- 6-month bar chart (same pattern as R7's ROI sub-tab).
- Campaign breakdown: per-campaign revenue + cost + ROI.

---

## STEP 2 — API Routes (14 routes)

| Route | Method | Purpose |
|---|---|---|
| `/api/v1/r5/proposals` | GET | List R5's pending proposals |
| `/api/v1/r5/proposals/[id]/approve` | POST | Approve a proposal |
| `/api/v1/r5/proposals/[id]/reject` | POST | Reject a proposal |
| `/api/v1/r5/campaigns` | GET | List campaigns |
| `/api/v1/r5/campaigns/[id]/performance` | GET | Campaign performance metrics |
| `/api/v1/r5/campaigns/[id]/pause` | POST | Pause a campaign |
| `/api/v1/r5/broadcasts` | GET | List broadcasts |
| `/api/v1/r5/segments` | GET | List audience segments |
| `/api/v1/r5/roi` | GET | Marketing ROI (monthly + trend) |
| `/api/v1/r5/ab-tests` | GET | A/B test results |
| `/api/v1/r5/preferences` | GET | R5 marketing preferences |
| `/api/v1/r5/preferences` | PATCH | Update preferences (offer type, tone, broadcast time) |
| `/api/v1/r5/dashboard/overview` | GET | Summary cards data |
| `/api/v1/r5/dashboard/campaigns` | GET | Paginated active campaigns |

All routes use `getAuthContext` (401 if not authenticated). All data is tenant-scoped.

---

## STEP 3 — Register the Dashboard Tab

Add `"marketing"` to the `DashboardTab` union in `src/lib/store.ts`. Add the dynamic import + COMMON_NAV entry + render branch in `src/components/dashboard/dashboard-view.tsx`. (Same pattern as R7's tab registration.)

---

## STEP 4 — Multilingual Support

R5 generates broadcast content in 12 Indian languages + Hinglish:
- Uses the existing `multilingual.ts` module (from R7 Phase 6) for language suffixes.
- `generateBroadcastContent` (Phase 1B) uses `getBriefingLanguage(tenantId)` to determine the language.
- For multi-language broadcasts, R5 generates separate content per language group + sends each group in their preferred language.
- The marketing dashboard tab shows the language for each broadcast.

---

## STEP 5 — Edge Cases (10 scenarios)

| Edge case | Implementation |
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

## STEP 6 — Tests

Create `tests/r5-phase-6.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | Marketing dashboard tab component exists | 5 |
| 2 | All 14 API routes exist | 14 |
| 3 | Dashboard tab registered in store.ts + dashboard-view.tsx | 3 |
| 4 | GET /api/v1/r5/proposals returns pending proposals | 2 |
| 5 | POST /api/v1/r5/proposals/[id]/approve executes the proposal | 3 |
| 6 | POST /api/v1/r5/proposals/[id]/reject updates status | 2 |
| 7 | GET /api/v1/r5/campaigns returns active campaigns | 2 |
| 8 | GET /api/v1/r5/roi returns monthly ROI | 3 |
| 9 | GET /api/v1/r5/segments returns auto-segmented lists | 2 |
| 10 | GET /api/v1/r5/ab-tests returns test results | 2 |
| 11 | PATCH /api/v1/r5/preferences updates preferences | 2 |
| 12 | Multilingual: broadcast content in Hindi contains Devanagari | 2 |
| 13 | Multilingual: broadcast content in Hinglish contains Roman script | 2 |
| 14 | Edge case: no customers in segment → broadcast skipped | 2 |
| 15 | Edge case: A/B test <100 recipients → test skipped | 2 |
| 16 | Edge case: 5 rejections → opportunity type suppressed | 2 |
| 17 | Edge case: multiple festivals → highest-demand picked | 2 |
| 18 | All source files exist + exports | 10 |

Total: ~50 assertions.

---

## CRITICAL — Do Not

1. **Do NOT show ROI metrics that can't be backed by data.** Use "Not yet available — needs more data" when there's no attribution data.
2. **Do NOT make the dashboard tab replace the existing Marketing tab** (if any). The R5 tab is a new tab — it doesn't replace any existing tab.
3. **Do NOT forget to handle the edge case where R5 is not active.** If `AiEmployeeRoleConfig { roleId: "R5", isActive: false }`, show "R5 Marketer is not active. Subscribe to R5 (₹1,499/mo)."
4. **Do NOT use expensive LLMs for the dashboard data.** Dashboard routes are database queries, not LLM calls.
5. **Do NOT include customer PII in the dashboard.** Show aggregate counts + segment names, not individual customer data.

---

## FINAL — All 6 R5 Phases Complete

After Phase 6, R5 Marketer is a fully state-of-the-art AI Marketing Manager:

| Capability | Phase | Status |
|---|---|---|
| Marketing Intelligence Engine (8 opportunity detectors) | 1A | ✅ |
| AI Broadcast Content Generation (12 languages) | 1B | ✅ |
| Auto-Segmentation (7 segments) | 1B | ✅ |
| Broadcast Execution + Performance Tracking | 1B | ✅ |
| Multi-Step Campaign Planning (festival, winback, birthday) | 2 | ✅ |
| Campaign Enrollment + Performance Tracking | 2 | ✅ |
| Cross-Agent Event Bus Integration | 3 | ✅ |
| ASSET Promotion Management | 4 | ✅ |
| A/B Testing Framework | 4 | ✅ |
| Marketing ROI Dashboard | 5 | ✅ |
| A/B Test Results Analyzer | 5 | ✅ |
| Learning Service (tracks owner approval patterns) | 5 | ✅ |
| Sentiment Monitor | 5 | ✅ |
| Marketing Dashboard Tab (6 sub-tabs) | 6 | ✅ |
| Multilingual Support (12 languages + Hinglish) | 6 | ✅ |
| Edge Case Handling (10 scenarios) | 6 | ✅ |

**Total: 6 phases, ~7,400 LOC, ~300 test assertions. R5 is the 3rd fully state-of-the-art AI Employee (after R1 Receptionist and R7 Personal Assistant).**

---

**END OF PHASE 6 PROMPT — END OF ALL 7 R5 PHASE PROMPTS**
