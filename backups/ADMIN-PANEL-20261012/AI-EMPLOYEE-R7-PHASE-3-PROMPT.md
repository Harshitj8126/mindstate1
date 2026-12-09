# R7 Personal Assistant — Phase 3 Implementation Prompt
## Proactive Detection + Multi-Agent Orchestration

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R7-PERSONAL-ASSISTANT-PRD.md` — read sections 3.3 (Proactive Problem Detection), 3.5 (Multi-Agent Orchestration), 4.5 (Multi-Agent Coordination), 6.1 (Integration with R1) before starting.
> **Previous phases:** Phase 1A built R7's Conversation Manager. Phase 1B built the daily briefing + context builder. Phase 2 built the query/command/insight handlers. This phase makes R7 proactive — it detects problems + alerts the owner + routes to other AI Employees.
> **Estimated effort:** 2-3 weeks, ~1,500 LOC, ~50 test assertions.
> **Goal:** After this phase, R7 proactively detects 12 types of business problems (stock-out, khaata overdue, revenue anomaly, compliance deadline, customer churn, festival opportunity, staff no-show, negative review, aggregator dispute, expiry alert, cash flow negative, refund spike), sends WhatsApp alerts to the owner with action buttons, and routes problems to the appropriate AI Employee (R1-R6) via the event bus.

---

## MISSION

R7 is not just reactive (answering owner questions) — it's proactive. It detects problems before the owner knows about them, alerts the owner via WhatsApp with actionable buttons, and orchestrates the other 6 AI Employees to handle the problem. This phase builds the detection layer + the alert layer + the orchestration layer.

---

## STEP 1 — Proactive Detector (`src/lib/r7-assistant/proactive-detector.ts`)

Build 12 problem-type detectors. Each detector is a function that takes `tenantId` + returns an array of detected problems (or empty if none).

### 1.1 `R7Problem` type

```typescript
export interface R7Problem {
  type: string                    // "stock_out" | "khaata_overdue" | "revenue_anomaly" | ...
  severity: "critical" | "high" | "medium" | "low"
  message: string                 // WhatsApp message for the owner
  alertText: string               // Short alert text for the WhatsApp button
  actionButton: { label: string; action: string }  // e.g. { label: "Reorder", action: "r7_action:reorder" }
  actionData: any                 // Data for the action (e.g. { productId, suggestedQty, supplierId })
  targetRoleId: string | null     // Which AI Employee to route to ("R1"|"R2"|"R3"|"R4"|"R5"|"R6"|null for R7 itself)
  eventPayload: any               // Event to publish to the AI Employee event bus
}
```

### 1.2 The 12 detectors

Each detector function: `async function detect{Type}(tenantId: string): Promise<R7Problem[]>`

| # | Detector | What it checks | Severity | Alert message | Action button | Target role |
|---|---|---|---|---|---|---|
| 1 | `detectStockOut` | InventoryItem (kirana) / SalonProduct / RestInventory / MedDrug / ElecProduct / MsmeProduct where stock < 5 OR days-to-out < 3 | high | "⚠️ {Product} will run out in {N} days. Reorder now?" | [Reorder] | R4 (Inventory Manager) |
| 2 | `detectKhaataOverdue` | Customer.khaataBalance > 0 + no payment in 30 days (reuses `getKhataAging` from `khata-analytics-service.ts`) | high | "⚠️ {Customer}'s khaata is {N} days overdue (₹{amount}). Send reminder?" | [Send Reminder] | R1 (to send the reminder via WhatsApp) |
| 3 | `detectRevenueAnomaly` | Yesterday's revenue dropped >30% vs 7-day average. Uses `OrderEvent` / `RestOrder` / `SalonInvoice` / etc. per vertical. | high | "⚠️ Yesterday's revenue was ₹{X} — {N}% below your weekly average. Investigate?" | [Investigate] | R7 itself |
| 4 | `detectRefundSpike` | Refund count >3× the weekly average. Queries `ReturnRecord` or `UniversalPayment` (status="refunded"). | medium | "⚠️ {N} refunds in the last 24h — unusual. Show details?" | [Show Details] | R3 (Customer Service) |
| 5 | `detectComplianceDeadline` | Checks `R7ComplianceTracker` (Phase 5 — for now uses hardcoded GST due dates: GSTR-3B due on 20th of each month). Returns items due within 7 days. | medium | "📋 {Compliance item} is due on {date}. I've pre-filled the form — review + file." | [Review] | R6 (Back-Office) |
| 6 | `detectCustomerChurn` | Customer.churnRiskScore > 70 + lastVisitAt > 45 days ago. Queries `Customer` table. | medium | "📈 {Customer} hasn't visited in {N} days (churn risk: {score}%). Send winback?" | [Send Winback] | R2 (Salesperson) |
| 7 | `detectFestivalOpportunity` | Uses `kirana-festivals.ts:getUpcomingFestivals` to find festivals within 12 days. Checks historical sales spike (last year same festival). | medium | "📈 {Festival} in {N} days. Last year {category} sales spiked {N}×. Prepare promo?" | [Prepare Promo] | R5 (Marketer) |
| 8 | `detectStaffNoShowRisk` | SalonAppointment with `scoreNoShowRisk > 60` (from `ai-employee-predictive.ts`) + staff not confirmed. For salon + coaching verticals. | medium | "👨‍🔧 {Staff} hasn't confirmed tomorrow's shift. Remind them?" | [Remind Staff] | R7 itself |
| 9 | `detectNegativeReview` | New `ElecReview` / `SalonFeedback` / `RestFeedback` with sentiment < -0.3 (created within last 24h). | medium | "⚠️ New {N}-star review from {Customer}: '{excerpt}'. Respond?" | [Draft Response] | R3 (Customer Service) |
| 10 | `detectAggregatorDispute` | `RestAggregatorReconciliation` with discrepancy > ₹500. For restaurant vertical only. | medium | "⚠️ Zomato/Swiggy reconciliation discrepancy of ₹{amount} for {date}. Dispute?" | [File Dispute] | R7 itself |
| 11 | `detectExpiryAlert` | `MedDrug.expiryDate < 30 days` (pharmacy) or `InventoryItem.expiryDate < 30 days` (kirana). | medium | "⚠️ {Product} expires in {N} days ({batch}). Discount + clear stock?" | [Create Discount] | R4 (Inventory Manager) |
| 12 | `detectCashFlowNegative` | `MsmeCashFlowForecast` shows negative balance in next 7 days (for MSME) OR `CashbankTransaction` shows low balance (for kirana). Uses `forecastCashFlow` from `ai-employee-predictive.ts` (cross-vertical — uses `UniversalInvoice` + `UniversalPayment`). | high | "🏦 Cash flow forecast shows negative balance of ₹{amount} by {date}. Collect pending dues?" | [Send Reminders] | R7 itself |

### 1.3 `detectAllProblems(tenantId: string): Promise<R7Problem[]>`

Runs all 12 detectors in parallel via `Promise.all`. Filters out empty results. Sorts by severity (critical > high > medium > low). Returns max 10 problems (to prevent spam — if more, batch into the next daily briefing).

### 1.4 Rate limiting

R7 sends max 3 proactive alerts per day per tenant. If `detectAllProblems` returns more than 3, R7 sends the top 3 immediately + includes the rest in the next daily briefing.

Track alerts sent today: `db.aiActionLog.count({ where: { tenantId, roleId: "R7", eventType: "proactive_alert", createdAt: { gte: startOfDay } } })`. If count >= 3, don't send more — add to the briefing instead.

---

## STEP 2 — Proactive Cron (`src/app/api/v1/cron/r7-proactive-check/route.ts`)

Mirror the Khata daily reminders cron pattern.

### 2.1 GET/POST handler

```
GET/POST /api/v1/cron/r7-proactive-check?secret=R7_CRON_SECRET
```

- Auth: `?secret=R7_CRON_SECRET` env var (required — 401 if missing).
- For each tenant with `AiEmployeeRoleConfig { roleId: "R7", isActive: true }`:
  1. Call `detectAllProblems(tenantId)`.
  2. If problems found + alerts sent today < 3:
     - Send the top 3 as WhatsApp alerts to `Tenant.ownerPhone`.
     - Each alert is a `sendRichResponse` with the alert text + action button.
     - Write an `AiActionLog` row (eventType="proactive_alert", roleId="R7").
  3. If problems found + alerts sent today >= 3:
     - Add the problems to the next daily briefing (store in a `R7PendingAlerts` cache or in the `AiActionLog` with status="pending_in_briefing").
  4. For each problem with `targetRoleId !== null`:
     - Publish an event to the AI Employee event bus (`ai-employee-event-bus.ts`) with `eventPayload`.
     - The target AI Employee (R1-R6) picks up the event in its next tick.
- Return: `{ tenantsProcessed, problemsDetected, alertsSent, eventsPublished }`.

### 2.2 Scheduling

The cron runs every 15 minutes (external scheduler). Not all detectors need to run every 15 min — add a `checkInterval` per detector:
- Stock/khaata: every 15 min (time-sensitive)
- Revenue/refund: hourly (daily metrics)
- Compliance: daily (deadlines don't change within hours)
- Customer churn: daily (churn risk is computed daily)
- Festival: daily (festivals don't appear within hours)
- Staff: every 15 min (shift changes)
- Review: hourly (reviews come in throughout the day)
- Aggregator: hourly (reconciliation happens at end of day)
- Expiry: daily (expiry dates don't change within hours)
- Cash flow: hourly (cash flow changes with each transaction)

The cron uses `Date.now() % (checkInterval * 60 * 1000)` to determine which detectors to run.

---

## STEP 3 — Multi-Agent Orchestrator (`src/lib/r7-assistant/orchestrator.ts`)

Build the orchestrator that routes detected problems to other AI Employees.

### 3.1 `routeToAIEmployee(problem: R7Problem, tenantId: string): Promise<void>`

Publishes an event to the existing `ai-employee-event-bus.ts` (from Phase F5):

```typescript
import { publishEvent } from "../ai-employee-event-bus"

async function routeToAIEmployee(problem: R7Problem, tenantId: string) {
  if (!problem.targetRoleId) return // R7 handles it itself

  await publishEvent({
    tenantId,
    eventType: problem.type,          // e.g. "stock_out", "khaata_overdue"
    sourceRoleId: "R7",
    targetRoleId: problem.targetRoleId,
    payload: problem.eventPayload,
    createdAt: new Date(),
  })
}
```

### 3.2 Event routing map

| Problem type | Target role | Event the target receives | What the target does |
|---|---|---|---|
| stock_out | R4 | `stock.critical` | R4 generates a reorder proposal |
| khaata_overdue | R1 | `khaata.overdue` | R1 sends a settlement reminder to the customer via WhatsApp (using `khata-settlement-rule.ts` from Phase 3) |
| customer_churn | R2 | `churn.risk` | R2 generates a winback broadcast proposal |
| festival_opportunity | R5 | `festival.upcoming` | R5 drafts a festival campaign proposal |
| negative_review | R3 | `complaint.logged` | R3 creates a ticket + routes to the owner |
| refund_spike | R3 | `anomaly.refund_spike` | R3 investigates + creates a summary |
| expiry_alert | R4 | `stock.expiry` | R4 generates a discount proposal to clear stock |
| compliance_deadline | R6 | `compliance.due` | R6 pre-fills the compliance form (GST, TDS, etc.) |
| revenue_anomaly | R7 | (R7 handles itself) | R7 includes in the next briefing + sends an alert |
| staff_no_show | R7 | (R7 handles itself) | R7 sends a WhatsApp reminder to the staff |
| aggregator_dispute | R7 | (R7 handles itself) | R7 drafts a dispute filing |
| cash_flow_negative | R7 | (R7 handles itself) | R7 sends "collect dues" alert with khaata reminders |

### 3.3 Cross-vertical anomaly detection

Replace the salon-only `detectAnomalies` function from `ai-employee-predictive.ts` with a cross-vertical version:

```typescript
export async function detectAnomaliesCrossVertical(tenantId: string, businessType: string): Promise<Anomaly[]> {
  // Uses UniversalInvoice + UniversalPayment (cross-vertical) instead of salon-specific tables
  const invoices = await db.universalInvoice.findMany({ where: { tenantId, ... } })
  const payments = await db.universalPayment.findMany({ where: { tenantId, ... } })
  // ... anomaly detection logic (revenue drop, payment failure spike, etc.)
}
```

The existing `detectAnomalies` (salon-only) is kept for backward compatibility; the cross-vertical version is used by R7.

---

## STEP 4 — Alert + Action Flow

When R7 detects a problem + sends an alert, the owner can take action via WhatsApp buttons:

### 4.1 Alert message format

```
⚠️ Stock Alert: Basmati Rice
Current stock: 4 bags (will run out in ~2 days)
Suggested reorder: 50 bags from Sharma Distributors (~₹4,500)

[Reorder Now] [Show Alternatives] [Ignore]
```

### 4.2 Button handling

The buttons use the `r7_action:` prefix (handled by Phase 1A's conversation manager + Phase 2's command handler):

```typescript
// In conversation-manager.ts interactive reply handler:
if (params.interactiveReplyId?.startsWith("r7_action:reorder")) {
  // Extract the problem data from the flowData (set when the alert was sent)
  const problem = ctx.flowData?.pendingProblem
  if (problem?.actionData?.productId) {
    // Start the reorder flow (Phase 2's multi-step command)
    return handleR7Command(ctx, params, { intent: "command", ... })
  }
}
if (params.interactiveReplyId?.startsWith("r7_action:ignore")) {
  // Mark the problem as ignored (for learning — Phase 5)
  await db.aiActionLog.create({ data: { tenantId, roleId: "R7", eventType: "alert_ignored", ... } })
  return { response: "OK. I'll include this in your next briefing if it's still an issue.", ... }
}
```

### 4.3 Event publication confirmation

When R7 routes a problem to another AI Employee (e.g. stock_out → R4), R7 confirms to the owner:

```
✅ I've notified R4 (Inventory Manager) about the stock shortage.
   R4 will generate a reorder proposal — you'll see it in the Pending Proposals panel.
```

---

## STEP 5 — Tests

Create `tests/r7-phase-3.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | R7Problem type has all fields | 6 |
| 2 | detectStockOut finds low-stock items for retail | 3 (array + item name + severity) |
| 3 | detectStockOut returns empty for a tenant with no low stock | 1 |
| 4 | detectKhaataOverdue finds overdue customers | 3 (array + customer name + days overdue) |
| 5 | detectRevenueAnomaly detects 30%+ drop | 2 (array + message contains "below average") |
| 6 | detectCustomerChurn finds high-risk customers | 3 (array + name + churnRiskScore > 70) |
| 7 | detectFestivalOpportunity finds upcoming festival | 2 (upcomingFestival + daysUntil) |
| 8 | detectExpiryAlert finds expiring drugs (pharmacy) | 2 (array + drug name) |
| 9 | detectCashFlowNegative detects negative forecast | 2 (array + message contains "negative") |
| 10 | detectAllProblems returns sorted by severity | 3 (array + first item is critical or high + sorted) |
| 11 | detectAllProblems returns max 10 | 2 (length <= 10) |
| 12 | Proactive cron sends alerts to active R7 tenants | 3 (alerts sent + AiActionLog written + WhatsApp message sent) |
| 13 | Proactive cron rate-limits to 3 alerts per day | 2 (first 3 alerts sent + 4th alert not sent) |
| 14 | Proactive cron is idempotent (doesn't re-send within 15 min) | 2 (first run sends + second run within 15 min skips) |
| 15 | Proactive cron requires R7_CRON_SECRET | 2 (401 if env var missing + 401 if wrong secret) |
| 16 | routeToAIEmployee publishes event for stock_out → R4 | 3 (event published + targetRoleId="R4" + eventType="stock_out") |
| 17 | routeToAIEmployee publishes event for khaata_overdue → R1 | 2 (event published + targetRoleId="R1") |
| 18 | routeToAIEmployee publishes event for festival_opportunity → R5 | 2 (event published + targetRoleId="R5") |
| 19 | R7 handles revenue_anomaly itself (no event published) | 2 (no event + alert sent to owner) |
| 20 | Alert message includes action button | 2 (sendRichResponse called + buttons array non-empty) |
| 21 | Owner taps "Reorder Now" → starts the reorder command flow | 2 (updatedFlow="r7_command" + flowData set) |
| 22 | Owner taps "Ignore" → problem logged as ignored | 2 (AiActionLog with eventType="alert_ignored" + confirmation message) |
| 23 | detectAllProblems checks interval (stock every 15 min, compliance daily) | 2 (stock detector runs + compliance detector skipped if not daily) |
| 24 | Cross-vertical anomaly detection works for non-salon verticals | 2 (anomalies detected for retail tenant using UniversalInvoice) |
| 25 | R7 confirms event routing to owner ("Notified R4 about stock") | 2 (response contains "Notified" + role name) |

Total: ~50 assertions.

---

## CRITICAL — Do Not

1. **Do NOT send more than 3 proactive alerts per day per tenant.** The rate limit is enforced via `AiActionLog` count. If more than 3 problems are detected, batch them into the next daily briefing instead of spamming the owner.
2. **Do NOT auto-execute actions from proactive alerts.** The alert is a notification + a button. The owner must tap the button to trigger the action. R7 never takes action without the owner's explicit tap.
3. **Do NOT route problems to AI Employees that are not active.** Check `AiEmployeeRoleConfig.isActive` for the target role before publishing an event. If the target role is not active, R7 handles the problem itself (includes it in the briefing + creates a proposal).
4. **Do NOT break the existing AI Employee event bus.** R7 publishes events using the existing `publishEvent` function from `ai-employee-event-bus.ts`. The event types (`stock.critical`, `churn.risk`, etc.) must match what the other AI Employees are already subscribing to (from Phase F5).
5. **Do NOT run all 12 detectors every 15 minutes.** Use the `checkInterval` per detector (stock/khaata every 15 min, compliance/festival daily, etc.) to avoid unnecessary DB load.

---

## NEXT PHASE HANDOFF

Phase 4 (Voice Interface + Document Understanding) depends on:
- R7 Conversation Manager (Phase 1A) — the voice handler transcribes + routes to the conversation manager
- Existing `transcribeAudio` in `whatsapp-service.ts` (ASR)
- Existing z-ai-web-dev-sdk TTS skill
- Existing `ocr-service.ts` + `ai-vlm-service.ts`

Phase 4 will:
1. Build the voice input handler (ASR transcription → intent detection → response)
2. Build the voice output handler (TTS synthesis for short briefings + summaries)
3. Build the document understanding handler (OCR for bills/invoices/receipts)
4. Wire voice + document into the conversation manager

---

**END OF PHASE 3 PROMPT**
