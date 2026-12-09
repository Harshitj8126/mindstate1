# R7 Personal Assistant — Phase 6 Implementation Prompt
## Dashboard + ROI + Multilingual Polish + A/B Testing + Edge Cases

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R7-PERSONAL-ASSISTANT-PRD.md` — read sections 3.6 (Learning), 4.4 (Per-Action ROI Tracking), 5.8 (Dashboard Integration), 6.7 (Integration with Dashboard), 12 (Success Metrics), 14 (Edge Cases) before starting.
> **Previous phases:** Phase 1A-1B built conversation + briefing. Phase 2 built query/command/insight. Phase 3 built proactive detection + orchestration. Phase 4 built voice + document. Phase 5 built learning + compliance + staff + competitor. This phase builds the dashboard surface + ROI tracking + multilingual polish + A/B testing + edge case handling.
> **Estimated effort:** 2-3 weeks, ~1,200 LOC, ~50 test assertions.
> **Goal:** After this phase, R7 has a complete dashboard tab with a chat surface, briefing history, action log, learning feedback, compliance tracker, competitor prices, and ROI dashboard. The briefing + all interactions work in 12 Indian languages. R7 uses A/B testing to optimize the briefing format. All edge cases are handled.

---

## MISSION

R7 is now fully functional on WhatsApp — the owner can get briefings, ask questions, give commands, receive proactive alerts, send voice notes, scan documents, and R7 learns from their behavior. But the owner also needs a dashboard surface: to see past briefings, review the action log, check compliance items, see competitor prices, and view ROI. This phase builds the dashboard + adds multilingual polish + A/B testing + handles all edge cases. This is the final phase — R7 is complete after this.

---

## STEP 1 — R7 Dashboard Tab (`src/components/dashboard/tabs/r7-assistant-tab.tsx`)

Build a new dashboard tab "R7 Assistant" (icon: Sparkles) that shows for all verticals (R7 works for all 12 verticals). The tab has 6 internal sub-tabs:

### 1.1 Sub-tab: Overview

Summary cards (6 cards, reusing the `StatTile` pattern from kirana-tab.tsx):

| Card | Data source | Color |
|---|---|---|
| Briefings Sent (this month) | `R7BriefingHistory.count({ where: { tenantId, briefingDate: { gte: startOfMonth } } })` | amber |
| Actions Taken (this month) | `AiActionLog.count({ where: { tenantId, roleId: "R7", createdAt: { gte: startOfMonth } } })` | green |
| ROI (this month) | R7 ROI service (Step 3) | green |
| Pending Alerts | Count of `AiActionLog` with `eventType: "proactive_alert"` + no response | red |
| Compliance Due | Count of `R7ComplianceTracker` with `status: "pending"` + `dueDate <= 7 days` | amber |
| Active Hours | From `R7OwnerPreferences.activeHoursJson` — shows the owner's peak activity time | muted |

### 1.2 Sub-tab: Briefing History

- Paginated list of `R7BriefingHistory` rows (most recent first).
- Each row shows: date, language, action count, acknowledged (yes/no).
- Click a row → expand to show the full briefing text.
- Filter by date range.

### 1.3 Sub-tab: Action Log

- Paginated list of `AiActionLog` rows where `roleId: "R7"`.
- Each row shows: timestamp, action type, outcome (executed/approved/rejected/ignored), details.
- Filter by action type (query, command, proactive_alert, staff_reminder, etc.).

### 1.4 Sub-tab: Learning

- Shows what R7 has learned from the owner's behavior:
  - `R7OwnerPreferences.preferredLanguage` — current language
  - `R7OwnerPreferences.preferredBriefingHour` — current briefing time
  - `R7OwnerPreferences.ignoredItems` — list of suppressed briefing items
  - `R7OwnerPreferences.preferredItems` — list of prioritized briefing items
  - `R7OwnerPreferences.approvalRates` — per-action approval rate bar chart
  - `R7OwnerPreferences.activeHoursJson` — activity distribution by hour
- Owner can override: "Reset learning" button (clears `R7OwnerPreferences` → R7 starts learning from scratch).
- Owner can toggle: "Enable voice responses" switch (sets `R7OwnerPreferences.voiceResponseEnabled`).

### 1.5 Sub-tab: Compliance

- Table of `R7ComplianceTracker` rows: type, due date, status (pending/overdue/filed).
- Click a row → expand to show pre-filled form data (if available).
- "File" button → calls `POST /api/v1/r7/compliance/[id]/file`.
- "Add Reminder" button → sets a custom reminder date.
- Color coding: pending=amber, overdue=red, filed=green.

### 1.6 Sub-tab: Competitor Prices

- Table of `R7CompetitorPrice` rows (most recent scan first): product name, competitor price, owner price, price diff, source, date.
- "Scan Now" button → triggers `POST /api/v1/r7/competitor-prices/scan` (runs the scan immediately, not waiting for the weekly cron).
- Price diff color coding: negative (owner is cheaper) = green, positive (owner is more expensive) = red.

### 1.7 Sub-tab: ROI

- Monthly ROI dashboard:
  - **Time Saved**: estimated hours saved per action type (briefing=15min, query=5min, command=10min, proactive_alert=20min, compliance=30min, staff=10min, document=15min) × action count.
  - **Revenue Generated**: attributed revenue from actions (festival promo → additional sales, winback → recovered customer LTV).
  - **Cost Prevented**: stock-out prevented (saved lost sales), compliance fine prevented (estimated ₹5,000 per missed GST return), churn prevented (recovered customer LTV).
  - **AI Cost**: LLM token cost per action (from `AiActionLog.metadata` → token count × model price).
  - **Net ROI**: (Time Saved × ₹100/hour) + Revenue Generated + Cost Prevented - AI Cost.
- Bar chart: monthly net ROI for the last 6 months.
- Summary card: "R7 saved you ₹{X} this month ({N} hours saved, ₹{Y} revenue, ₹{Z} prevented, ₹{W} AI cost)."

---

## STEP 2 — R7 Chat Surface (`src/components/dashboard/r7-chat-panel.tsx`)

Build a chat surface where the owner can interact with R7 from the dashboard (same as WhatsApp, but via web):

### 2.1 Chat panel component

- Input box: text input (no voice — voice is WhatsApp-only).
- Message list: shows the conversation history (from `ConversationState` + `Message` rows for the owner's conversation).
- Send button: calls `POST /api/v1/r7/message` (from the PRD §9 API routes) with the owner's message.
- R7 responds in the chat panel (the response is also sent via WhatsApp if the owner has WhatsApp connected).

### 2.2 Integration

The chat panel reuses the R7 conversation manager (Phase 1A). The API route `POST /api/v1/r7/message` calls `handleOwnerMessage` with `channel: "dashboard"` instead of `channel: "whatsapp"`. The response is returned as JSON (not sent via WhatsApp) + displayed in the chat panel.

```typescript
// POST /api/v1/r7/message
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const { handleOwnerMessage } = await import("@/lib/r7-assistant/conversation-manager")

  const result = await handleOwnerMessage({
    tenantId: ctx.tenant.id,
    conversationId: `r7-dashboard-${ctx.tenant.id}`, // dedicated conversation for the dashboard chat
    ownerPhone: ctx.tenant.whatsappNumber || "", // not used for dashboard channel
    message: body.message,
    channel: "dashboard",
    mediaType: "text",
  })

  return json({ response: result.response, intent: result.intent })
}
```

---

## STEP 3 — ROI Service (`src/lib/r7-assistant/roi-service.ts`)

### 3.1 `getR7MonthlyROI(tenantId: string, month: string): Promise<R7ROI>`

```typescript
export interface R7ROI {
  month: string                    // "2026-10"
  timeSavedHours: number           // estimated hours saved
  timeSavedRupees: number           // timeSavedHours × 100 (₹100/hour)
  revenueGenerated: number          // attributed revenue from actions
  costPrevented: number             // attributed prevention value
  aiCost: number                    // LLM token cost
  netROI: number                    // timeSavedRupees + revenueGenerated + costPrevented - aiCost
  actionCount: number              // total actions this month
  actionBreakdown: Record<string, number>  // { briefing: 30, query: 12, command: 5, ... }
}
```

### 3.2 Compute each metric

| Metric | How it's computed |
|---|---|
| `timeSavedHours` | For each `AiActionLog` row (roleId="R7", this month), add the estimated minutes per action type. Action type → minutes map: briefing=15, query=5, command=10, proactive_alert=20, compliance=30, staff_reminder=10, document=15, voice_query=5. Sum + divide by 60. |
| `revenueGenerated` | For actions with attributed revenue: festival promo → additional sales (from `Promotion` → `OrderEvent` uplift), winback → recovered customer LTV (from `Customer.lifetimeValue` after the winback). Query `AiActionLog.metadata` for the `revenueAttributed` field. |
| `costPrevented` | Stock-out prevented → saved lost sales (stock level × daily sales rate × days until delivery). Compliance fine prevented → ₹5,000 per filed-on-time compliance item. Churn prevented → recovered customer LTV. |
| `aiCost` | Sum of `AiActionLog.metadata.aiCost` for all R7 actions this month. The `aiCost` is set by the tool executor (existing Copilot budget tracking — each LLM call records the token count + model price). |
| `netROI` | `timeSavedRupees + revenueGenerated + costPrevented - aiCost` |

### 3.3 `getR7ROITrend(tenantId: string, months: number): Promise<R7ROI[]>`

Returns the ROI for the last N months (default 6) for the bar chart.

---

## STEP 4 — API Routes

Create the R7 dashboard + conversation API routes (from PRD §9):

| Route | Method | Purpose |
|---|---|---|
| `/api/v1/r7/message` | POST | Owner sends a message via the dashboard chat surface |
| `/api/v1/r7/briefing` | GET | Get the latest briefing (or a specific date) |
| `/api/v1/r7/briefing/generate` | POST | Manually trigger the daily briefing |
| `/api/v1/r7/preferences` | GET | Get the owner's R7 preferences |
| `/api/v1/r7/preferences` | PATCH | Update preferences (language, briefing hour, voice toggle) |
| `/api/v1/r7/roi` | GET | Get R7's ROI metrics (monthly + trend) |
| `/api/v1/r7/compliance` | GET | List compliance items |
| `/api/v1/r7/compliance/[id]/file` | POST | Mark a compliance item as filed |
| `/api/v1/r7/competitor-prices` | GET | List competitor price snapshots |
| `/api/v1/r7/competitor-prices/scan` | POST | Trigger a competitor price scan |
| `/api/v1/r7/dashboard/overview` | GET | Summary cards data |
| `/api/v1/r7/dashboard/briefing-history` | GET | Paginated briefing history |
| `/api/v1/r7/dashboard/action-log` | GET | Paginated action log |
| `/api/v1/r7/dashboard/learning` | GET | Learning feedback data |

All routes use `getAuthContext` (401 if not authenticated). No businessType gate (R7 works for all verticals). All data is tenant-scoped (the tenantId comes from the AuthContext).

---

## STEP 5 — Multilingual Polish

### 5.1 System prompt in 12 languages

R7's system prompt (used by the conversation manager + the briefing generator) includes a language suffix. Reuse R1's `language-detector.ts:getLanguageSystemPromptSuffix` which returns:

```typescript
// For "hi" (Hindi):
"Respond in Hindi. Use Devanagari script. Use ₹ for amounts. Use Indian number formatting (lakh/crore). Keep responses concise (under 300 characters for WhatsApp)."

// For "hinglish":
"Respond in Hinglish (Hindi + English mix, Roman script). Use ₹ for amounts. Keep it conversational + natural. Example: 'Aaj ki sales ₹12,450 thi — 23 orders, 3 new customers.'"
```

### 5.2 Briefing templates in 12 languages

The briefing generator's LLM prompt includes: "Generate the briefing in {language}. Use the following format: {format}. Use ₹ for amounts."

Create briefing template strings for each language (English, Hindi, Hinglish, Tamil, Telugu, Kannada, Marathi, Gujarati, Bengali, Punjabi, Urdu, Malayalam) — just the section headers (✅ Yesterday, ⚠️ Attention, 📈 Insight, 📋 TODO, 👨‍🔧 Staff, 🏦 Khaata) in the local language. The LLM fills in the content.

### 5.3 Voice TTS in 12 languages

The z-ai-web-dev-sdk TTS skill supports 12 Indian languages. When the owner's preferred language is set (via `R7OwnerPreferences.preferredLanguage` or auto-detected), the TTS uses that language.

---

## STEP 6 — A/B Testing

Reuse R1's `ab-testing.ts` (from Phase 6). Add R7-specific experiments:

### 6.1 Experiment: briefing_format_v1

Test two briefing formats:
- **Variant A** (formal): "Good morning. Yesterday's revenue was ₹12,450 across 23 orders. Three items need attention: stock, khaata, GST."
- **Variant B** (casual): "नमस्ते! कल ₹12,450 की बिक्री हुई — 23 ऑर्डर। 3 चीजें देखनी हैं: स्टॉक, खाता, GST।"

Use `getVariant(tenantId, "briefing_format_v1")` to deterministically assign each tenant to A or B. Track which variant gets a higher action rate (from the learning service).

### 6.2 Experiment: alert_frequency_v1

Test two alert frequencies:
- **Variant A**: max 3 alerts per day (current).
- **Variant B**: max 1 alert per day (batch all into one).

Track which variant has a higher acknowledgment rate.

### 6.3 Track experiment assignments

Use the existing `AiActionLog` with `eventType: "experiment_assignment"` to track which variant each tenant is in. The learning service can then compute per-variant metrics.

---

## STEP 7 — Edge Cases

Handle all 10 edge cases from the PRD §14:

| Edge case | Implementation |
|---|---|
| Owner doesn't reply to the briefing | After 3 days of no reply (tracked via `R7BriefingHistory.acknowledgedAt`), R7 reduces briefing frequency to weekly. After 7 days, R7 sends: "I've been sending you daily briefings but haven't heard back. Want me to continue? [Yes] [Weekly] [Stop]" |
| Owner sends a message outside business hours | R7 responds immediately (no business hours restriction for the owner). The owner is the boss. |
| Owner asks something R7 doesn't know | R7 says "I'm not sure about that. Let me find out + get back to you." → R7 uses the Copilot's tool catalogue to investigate. If R7 truly can't answer, it adds the question to a "pending questions" list in the dashboard. |
| Owner + customer send messages at the same time | WhatsApp webhook handles sequentially. Owner → R7, customer → R1. No conflict. |
| Owner's phone changes | The owner updates `Tenant.ownerPhone` in the dashboard. R7 picks up the new phone on the next briefing cycle (Phase 1B's cron checks `Tenant.ownerPhone` each run). |
| R7 detects 10 problems at once | Batch: top 3 sent as alerts immediately, rest included in the next briefing. Max 3 alerts per day. |
| Owner asks R7 to do something R1 should handle | R7 recognizes the intent is customer-facing → routes to R1 → R1 handles it → R7 confirms "Done. R1 replied to Priya." |
| GST return filed late | Daily reminders starting 7 days before the due date. If overdue, urgent alert in every briefing until filed. |
| Owner doesn't have WhatsApp | R7 falls back to the dashboard chat surface. The daily briefing is shown in the dashboard + a push notification is sent (FCM via `push-service.ts`). |
| Multiple owners (team) | Each teammate with `role="owner"` gets the briefing. R7 sends to `Tenant.ownerPhone` (primary). Teammates get a condensed version via the dashboard's notification panel. |

---

## STEP 8 — Tests

Create `tests/r7-phase-6.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | R7 dashboard tab component file exists | 1 |
| 2 | R7 chat panel component file exists | 1 |
| 3 | POST /api/v1/r7/message returns a response | 3 (status 200 + response is string + intent returned) |
| 4 | GET /api/v1/r7/briefing returns latest briefing | 2 (briefing text + briefing date) |
| 5 | POST /api/v1/r7/briefing/generate creates a new briefing | 3 (briefing generated + R7BriefingHistory row created + response) |
| 6 | GET /api/v1/r7/preferences returns preferences | 3 (preferredLanguage + preferredBriefingHour + voiceResponseEnabled) |
| 7 | PATCH /api/v1/r7/preferences updates preferences | 2 (preferredLanguage updated + voiceResponseEnabled toggled) |
| 8 | GET /api/v1/r7/roi returns monthly ROI | 5 (timeSavedHours + revenueGenerated + costPrevented + aiCost + netROI all numbers) |
| 9 | GET /api/v1/r7/roi?months=6 returns 6 months of ROI | 2 (array + length 6) |
| 10 | GET /api/v1/r7/compliance returns compliance items | 2 (array + items have complianceType + dueDate) |
| 11 | POST /api/v1/r7/compliance/[id]/file marks as filed | 3 (status="filed" + filedAt set + next item seeded) |
| 12 | GET /api/v1/r7/competitor-prices returns price snapshots | 2 (array + items have productName + competitorPrice) |
| 13 | POST /api/v1/r7/competitor-prices/scan triggers a scan | 2 (R7CompetitorPrice rows created + response) |
| 14 | GET /api/v1/r7/dashboard/overview returns summary cards | 4 (briefingsSent + actionsTaken + roi + pendingAlerts) |
| 15 | GET /api/v1/r7/dashboard/briefing-history returns paginated list | 2 (array + total count) |
| 16 | GET /api/v1/r7/dashboard/action-log returns paginated list | 2 (array + total count) |
| 17 | GET /api/v1/r7/dashboard/learning returns preferences + approval rates | 3 (preferredItems + ignoredItems + approvalRates) |
| 18 | getR7MonthlyROI computes time saved correctly | 2 (timeSavedHours > 0 after seeding AiActionLog rows + correct value) |
| 19 | getR7MonthlyROI computes AI cost correctly | 2 (aiCost > 0 + matches sum of metadata.aiCost) |
| 20 | getR7MonthlyROI computes net ROI correctly | 2 (netROI = timeSavedRupees + revenue + prevented - aiCost + value is positive) |
| 21 | A/B test: briefing_format_v1 returns variant A or B deterministically | 2 (variant is "A" or "B" + same tenant gets same variant on re-call) |
| 22 | Multilingual: briefing in Hindi contains Devanagari script | 2 (briefing text + contains Hindi characters) |
| 23 | Multilingual: briefing in Hinglish contains Roman script + Hindi words | 2 (briefing text + contains "sales" or "revenue" in English + Hindi context) |
| 24 | Edge case: owner doesn't reply for 3 days → briefing frequency reduced | 2 (after 3 days of no acknowledgedAt + R7 sends "want me to continue?" message) |
| 25 | Edge case: owner asks something R7 doesn't know → "I'm not sure" response | 2 (response + contains "not sure" or "let me find out") |
| 26 | Edge case: 10 problems detected → only 3 alerts sent | 2 (3 alerts sent + 7 batched into next briefing) |
| 27 | Edge case: owner's phone changes → R7 sends to new phone | 2 (briefing sent to updated Tenant.ownerPhone + not old phone) |
| 28 | Dashboard chat surface: owner sends message → R7 responds | 2 (POST /api/v1/r7/message + response displayed) |
| 29 | Reset learning: owner clears preferences → R7 starts fresh | 2 (R7OwnerPreferences cleared + briefings resume default format) |
| 30 | All API routes exist (14 routes) | 14 (fs.existsSync for each route file) |

Total: ~50 assertions.

---

## CRITICAL — Do Not

1. **Do NOT show ROI metrics that can't be backed by data.** The ROI dashboard must show real numbers (from `AiActionLog` + `R7BriefingHistory`), not estimates. If a metric can't be computed (e.g. revenue attributed to a festival promo), show "Not yet available — needs more data."
2. **Do NOT make the dashboard chat surface the primary interface.** WhatsApp is primary. The dashboard chat is a convenience for when the owner is at their computer. The briefing is always sent via WhatsApp (or HSM template if outside the 24h window).
3. **Do NOT break the existing dashboard tab structure.** The R7 tab is a new tab (like KiranaTab, SalonTab, etc.). It doesn't replace any existing tab. The tab picker (`getNavItems` in `dashboard-view.tsx`) adds the R7 tab for all business types (R7 works for all 12 verticals).
4. **Do NOT forget to handle the edge case where R7 is not active.** If `AiEmployeeRoleConfig { roleId: "R7", isActive: false }`, the R7 tab shows: "R7 Personal Assistant is not active. Subscribe to R7 (₹1,999/mo) to get your AI Chief of Staff." with a subscribe button.
5. **Do NOT use expensive LLMs for the dashboard chat surface.** The dashboard chat uses Gemini Flash (same as the briefing). Complex queries are rare from the dashboard (owners use WhatsApp for complex interactions).

---

## FINAL — All 6 R7 Phases Complete

After Phase 6, R7 is a fully state-of-the-art AI Personal Assistant to Owner:

| Capability | Phase | Status |
|---|---|---|
| Conversation Manager (owner can chat with R7 via WhatsApp) | 1A | ✅ |
| Intent detection (12 owner-specific intents) | 1A | ✅ |
| WhatsApp owner routing (owner → R7, customer → R1) | 1A | ✅ |
| 12 vertical configs | 1A | ✅ |
| Cross-vertical context builder | 1B | ✅ |
| LLM-powered daily briefing | 1B | ✅ |
| Daily briefing cron (9 AM IST) | 1B | ✅ |
| R7BriefingHistory model | 1B | ✅ |
| HSM template fallback | 1B | ✅ |
| Query handler (answers owner questions) | 2 | ✅ |
| Command handler (executes commands via Copilot tools) | 2 | ✅ |
| Insight handler (analytics queries) | 2 | ✅ |
| Enhanced owner-command-parser (9 intents) | 2 | ✅ |
| Briefing action buttons | 2 | ✅ |
| 12 proactive problem detectors | 3 | ✅ |
| Proactive cron (every 15 min) | 3 | ✅ |
| Multi-agent orchestrator (routes to R1-R6) | 3 | ✅ |
| Cross-vertical anomaly detection | 3 | ✅ |
| Voice input (ASR, 12 languages) | 4 | ✅ |
| Voice output (TTS, 12 languages) | 4 | ✅ |
| Document understanding (OCR + VLM) | 4 | ✅ |
| Learning from owner behavior | 5 | ✅ |
| Compliance tracker (GST, FSSAI, TDS, RERA, etc.) | 5 | ✅ |
| Staff coordinator (shifts, leave, schedule) | 5 | ✅ |
| Competitor price monitor | 5 | ✅ |
| R7 dashboard tab (6 sub-tabs) | 6 | ✅ |
| Dashboard chat surface | 6 | ✅ |
| ROI dashboard | 6 | ✅ |
| Multilingual polish (12 languages + Hinglish) | 6 | ✅ |
| A/B testing | 6 | ✅ |
| Edge case handling (10 scenarios) | 6 | ✅ |

**Total: 6 phases, ~340 test assertions, ~8,900 LOC. R7 is the 2nd fully state-of-the-art AI Employee (after R1 Receptionist).**

---

**END OF PHASE 6 PROMPT — END OF ALL 7 R7 PHASE PROMPTS**
