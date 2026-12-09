# R7 Personal Assistant — Phase 1B Implementation Prompt
## Daily Briefing + Cross-Vertical Context Building

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R7-PERSONAL-ASSISTANT-PRD.md` — read sections 3.1 (Daily Briefing), 5.6 (Data/Context Layer), 7 (Per-Vertical Customization) before starting.
> **Previous phase:** Phase 1A built R7's Conversation Manager + intent detector + WhatsApp owner routing + 12 vertical configs. The "briefing" intent handler in Phase 1A is a stub. This phase replaces it with the real briefing generator.
> **Estimated effort:** 2-3 weeks, ~1,000 LOC, ~50 test assertions.
> **Goal:** Build the cross-vertical context builder (loads data from the tenant's vertical ERP) + the LLM-powered daily briefing generator + the daily briefing cron endpoint + the R7BriefingHistory Prisma model. After this phase, the owner receives a daily WhatsApp briefing at 9 AM IST with vertical-specific data.

---

## MISSION

Phase 1A built the conversation foundation — the owner can send a WhatsApp message + R7 detects it + routes to the right handler. But the "briefing" handler is a stub. This phase builds the real briefing: a daily summary sent to the owner via WhatsApp at 9 AM IST, containing yesterday's revenue, stock alerts, khaata dues, GST status, staff updates, and growth insights — all adapted to the tenant's business type.

---

## STEP 1 — Schema Changes

Add the `R7BriefingHistory` model to `prisma/schema.prisma` (after the existing AiEmployeeRoleConfig model):

```prisma
// ─── R7 Phase 1B — Briefing History ────────────────────────────────────────
model R7BriefingHistory {
  id              String   @id @default(cuid())
  tenantId        String
  briefingDate    DateTime
  briefingText    String   // the full WhatsApp message sent to the owner
  briefingJson    String?  // structured JSON: { revenue, orders, alerts, insights, todo, staff, khaata }
  language        String   @default("en") // en|hi|hinglish|ta|te|kn|mr|gu|bn|pa|ur|ml
  acknowledgedAt  DateTime? // when the owner replied "ok" or took an action
  actionCount     Int      @default(0) // how many actions the owner took from this briefing
  createdAt       DateTime @default(now())

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId, briefingDate])
}
```

Add `r7BriefingHistory R7BriefingHistory[]` to the Tenant model's relations.

Also add to Tenant:
```prisma
r7LastBriefingAt  DateTime? // when R7 last sent a briefing (for the cron's idempotency check)
```

Run `bun run db:push`.

---

## STEP 2 — Cross-Vertical Context Builder (`src/lib/r7-assistant/context-builder.ts`)

Build a function that loads business data from the tenant's vertical ERP tables. This mirrors R1's `business-context-loader.ts` (320 LOC, 12 verticals) but loads **summary data** for the briefing (not conversation context for RAG).

### 2.1 `buildR7BriefingContext(tenantId: string): Promise<R7BriefingContext>`

```typescript
export interface R7BriefingContext {
  tenantId: string
  businessType: string
  businessName: string
  ownerName: string | null
  ownerPhone: string | null
  // ─── Yesterday's metrics (cross-vertical)
  yesterdayRevenue: number
  yesterdayOrderCount: number
  yesterdayNewCustomers: number
  // ─── Today's schedule (per vertical)
  todayAppointments: number      // salon/clinic/coaching appointments
  todayReservations: number     // restaurant reservations
  todayServiceBookings: number   // auto service bookings
  todayBatches: number          // coaching batches scheduled
  // ─── Alerts
  lowStockItems: Array<{ name: string; stock: number; unit: string | null; daysToOut: number | null }>
  khaataSummary: { totalOutstanding: number; overdueCount: number; topDues: Array<{ name: string; phone: string; balance: number; daysOverdue: number }> }
  expiringItems: Array<{ name: string; expiryDate: Date; daysToExpiry: number }>
  // ─── Compliance
  gstLiability: number
  gstDueDate: Date | null
  // ─── Staff
  staffOnLeave: Array<{ name: string; reason: string }>
  // ─── Insights
  topProducts: Array<{ name: string; qty: number; revenue: number }>
  churnRiskCustomers: Array<{ name: string; phone: string; churnRiskScore: number; lastVisitDays: number }>
  // ─── Festival
  upcomingFestival: { name: string; daysUntil: number; historicalSalesMultiplier: number } | null
  // ─── R1 status
  r1YesterdayConversations: number
  r1YesterdayEscalations: number
  r1YesterdayAutoResolved: number
}
```

### 2.2 Per-vertical data loading

The context builder loads different data based on `Tenant.businessType`:

| businessType | Revenue source | Stock source | Appointments source | Staff source |
|---|---|---|---|---|
| retail | OrderEvent (createdAt within yesterday) + MarketplaceOrder | InventoryItem (quantityInStock < threshold) | — | StaffSchedule |
| restaurant | RestOrder | RestInventory | RestReservation | RestStaffShift |
| medical_store | UniversalInvoice | MedDrug (expiryDate < 30 days) | ClinicAppointment (if subType=clinic) | — |
| salon | SalonInvoice | SalonProduct | SalonAppointment | SalonLeave |
| electronics | ElecSale | ElecProduct | — | — |
| auto_service | AutoServiceRecord | AutoSparePart | AutoServiceBooking | — |
| travel | TravelBooking | — | — | — |
| real_estate | CrmBooking (paymentAmount) | — | CrmSiteVisit | — |
| coaching | CoachingFeeRecord | — | CoachingBatch (today's schedule) | CoachLeaveRequest |
| msme | MsmeProduct (sales via MsmeServiceDelivery) | MsmeProduct | — | MsmePayroll |
| agency | AgencyClient (billing) | — | — | — |
| other | OrderEvent | InventoryItem (if exists) | — | StaffSchedule |

For each vertical, the context builder:
1. Queries the revenue source for yesterday's total (sum of `totalAmount` or `grandTotalPaise/100`)
2. Counts the orders/bookings/invoices created yesterday
3. Queries the stock source for items below threshold
4. Queries the appointments source for today's schedule
5. Queries the staff source for staff on leave today

**Cross-vertical data** (loaded for ALL verticals):
- Khaata: `Customer.khaataBalance > 0` + `CustomerLedgerEntry` for overdue computation (reuses `getCustomersWithDues` from `src/lib/kirana-customer-ledger.ts`)
- GST: `kirana-gst-report.ts:generateGstReport` for retail, or `gst-report.ts` for others
- Customers: `Customer` table (createdAt within yesterday, churnRiskScore > 70)
- Festival: `kirana-festivals.ts:getUpcomingFestivals` (cross-vertical — festivals affect all retail/F&B)
- R1 status: `Conversation` + `AiEscalationLog` for yesterday

### 2.3 Performance

All queries use `Promise.all` for parallel loading. The context builder completes in <2s for any tenant (the queries are indexed — `@@index([tenantId, createdAt])` on all relevant tables).

---

## STEP 3 — Briefing Generator (`src/lib/r7-assistant/briefing-generator.ts`)

Build the LLM-powered daily briefing generator.

### 3.1 `generateDailyBriefing(tenantId: string): Promise<{ text: string; json: string }>`

1. Call `buildR7BriefingContext(tenantId)` (Step 2) to load the context.
2. Load the owner's preferred language from `AiEmployeeRoleConfig.preferredLanguage` (default "auto" → detect from the owner's recent WhatsApp messages using `language-detector.ts:detectLanguage` from R1).
3. Build the LLM prompt:
   - System prompt: "You are the Personal Assistant to a {businessType} business owner. Generate a concise daily briefing in {language}. Use the data provided. Format it as a WhatsApp message with emojis. Include: ✅ yesterday's summary, ⚠️ urgent items with action suggestions, 📈 insights, 📋 TODO items, 👨‍🔧 staff status, 🏦 khaata status (if applicable). Keep it under 500 characters. Use ₹ for amounts."
   - User prompt: JSON.stringify the `R7BriefingContext` (the context data from Step 2).
4. Call `simpleChat` (from `src/lib/ai.ts`) with the system + user prompts. Use **Gemini 2.5 Flash** (the cheapest model — the briefing is sent every day, cost matters). The model router (`ai-agent-router.ts`) selects it based on the task type "briefing" (add a new task type to the router).
5. Post-process the LLM response:
   - Ensure it's under 500 characters (truncate if needed — WhatsApp messages >1024 chars get split).
   - Ensure amounts use ₹ + Indian number formatting (reuse `formatINR` from `kirana-upi.ts`).
   - If the context has alerts (low stock, khaata overdue, etc.), ensure they're included.
6. Build the structured JSON (for `R7BriefingHistory.briefingJson`): `{ revenue, orders, alerts: [...], insights: [...], todo: [...], staff: [...], khaata: {...} }`.
7. Return `{ text: string, json: string }`.

### 3.2 WhatsApp button attachment

After generating the briefing text, attach action buttons for the top 3 urgent items:

```typescript
// If there are urgent alerts, add buttons
const buttons: Array<{ label: string; action: string }> = []
if (context.lowStockItems.length > 0) {
  buttons.push({ label: "Reorder Stock", action: `r7_action:reorder` })
}
if (context.khaataSummary.overdueCount > 0) {
  buttons.push({ label: "Send Khaata Reminders", action: `r7_action:khaata_remind` })
}
if (context.gstDueDate && daysUntil(context.gstDueDate) <= 7) {
  buttons.push({ label: "Review GST", action: `r7_action:gst_review` })
}
if (context.upcomingFestival) {
  buttons.push({ label: "Prepare Festival Promo", action: `r7_action:festival_prep` })
}

// Send via sendRichResponse (or sendButtons)
if (buttons.length > 0) {
  await sendRichResponse(ownerPhone, { text: briefingText, rich: [{ type: "buttons", title: "Actions", buttons: buttons.slice(0, 3) }] }, tenantId)
} else {
  await sendMessage(ownerPhone, briefingText)
}
```

The button actions (`r7_action:reorder`, `r7_action:khaata_remind`, etc.) are handled by R7's conversation manager (Phase 1A's `handleOwnerMessage` detects the interactive reply + routes to the appropriate handler — Phase 2 fills in the command execution).

### 3.3 HSM template fallback

If the owner hasn't messaged in the last 24 hours (outside the session window), R7 uses an HSM template to send the briefing. Create a WhatsApp template:

```
Template name: r7_daily_briefing
Language: en (plus hi, ta, te, kn, mr, gu, bn, pa, ur, ml)
Body: "📊 Your daily business briefing is ready. Tap to view."
Button: "View Briefing" → opens the full briefing text (sent as a follow-up session message triggered by the button tap)
```

The flow:
1. Cron sends the HSM template (`sendTemplateMessage`) to the owner's phone.
2. The owner taps "View Briefing" → WhatsApp sends a `button_reply` webhook → `whatsapp-service.ts:receiveMessage` detects it as an owner message → routes to R7 → R7 detects the `r7_view_briefing` action → sends the full briefing text (as a session message, now within the 24h window).

---

## STEP 4 — Daily Briefing Cron (`src/app/api/v1/cron/r7-daily-briefing/route.ts`)

Mirror the Khata monthly billing cron pattern (`src/app/api/v1/cron/khata-monthly-billing/route.ts`).

### 4.1 GET/POST handler

```
GET/POST /api/v1/cron/r7-daily-briefing?secret=R7_CRON_SECRET
```

- Auth: `?secret=R7_CRON_SECRET` env var (required — return 401 if missing, same pattern as the Khata cron Phase 3 gap-fix).
- For each tenant with `AiEmployeeRoleConfig { roleId: "R7", isActive: true }`:
  1. Check `Tenant.r7LastBriefingAt` — if it was sent within the last 12 hours, skip (idempotency — prevents duplicate briefings if the cron runs twice).
  2. Call `generateDailyBriefing(tenantId)` → get the briefing text + JSON.
  3. Send via WhatsApp (`sendRichResponse` or `sendTemplateMessage` for HSM fallback).
  4. Write `R7BriefingHistory` row.
  5. Update `Tenant.r7LastBriefingAt = now()`.
- Return an aggregate summary: `{ tenantsProcessed, briefingsSent, briefingsSkipped, errors }`.

### 4.2 Scheduling

The cron is triggered by an external scheduler (Vercel cron, or a system cron) at 9 AM IST daily. The cron endpoint is the same pattern as the existing Khata crons.

---

## STEP 5 — Replace Phase 1A's Briefing Stub

In Phase 1A's `conversation-manager.ts`, the "briefing" intent handler was a stub. Replace it:

```typescript
case "briefing":
  // Phase 1B — generate the real briefing
  const { generateDailyBriefing } = await import("./briefing-generator")
  const briefing = await generateDailyBriefing(params.tenantId)
  await sendMessage(params.ownerPhone, briefing.text)
  // Write the briefing to history (if not already written by the cron)
  await db.r7BriefingHistory.create({
    data: {
      tenantId: params.tenantId,
      briefingDate: new Date(),
      briefingText: briefing.text,
      briefingJson: briefing.json,
      language: "en", // or detected language
    },
  }).catch(() => {}) // best-effort — may already exist from the cron
  return { responseSent: true, intent: "briefing" }
```

Also handle the "brief me" command from the owner — when the owner sends "brief me" or "what happened today", R7 generates the briefing on demand (same function, just triggered by the owner instead of the cron).

---

## STEP 6 — Tests

Create `tests/r7-phase-1b.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | R7BriefingHistory model accessible via Prisma | 1 (create + read) |
| 2 | Tenant.r7LastBriefingAt field exists + is nullable | 2 |
| 3 | buildR7BriefingContext returns the correct shape | 12 (all fields are correct types) |
| 4 | buildR7BriefingContext returns 0 for a tenant with no data | 6 (revenue 0, orders 0, newCustomers 0, etc.) |
| 5 | buildR7BriefingContext loads revenue for retail (kirana) | 3 (revenue > 0 after seeding an OrderEvent, orderCount > 0, newCustomers > 0) |
| 6 | buildR7BriefingContext loads revenue for restaurant | 2 (revenue from RestOrder, orderCount) |
| 7 | buildR7BriefingContext loads revenue for salon | 2 (revenue from SalonInvoice) |
| 8 | buildR7BriefingContext loads revenue for coaching | 2 (revenue from CoachingFeeRecord) |
| 9 | buildR7BriefingContext loads low stock for retail | 2 (lowStockItems array + items have name/stock) |
| 10 | buildR7BriefingContext loads khaata summary | 4 (totalOutstanding, overdueCount, topDues array, topDues have name/phone/balance) |
| 11 | buildR7BriefingContext loads R1 status | 3 (r1YesterdayConversations, r1YesterdayEscalations, r1YesterdayAutoResolved) |
| 12 | buildR7BriefingContext loads upcoming festival | 2 (upcomingFestival or null + if not null has name/daysUntil) |
| 13 | generateDailyBriefing returns non-empty text | 2 (text is string + length > 50) |
| 14 | generateDailyBriefing returns structured JSON | 3 (json is string + parseable + has revenue/alerts/insights fields) |
| 15 | generateDailyBriefing includes ⚠️ for urgent items | 2 (text contains "⚠️" when there are alerts) |
| 16 | generateDailyBriefing includes 📊 emoji | 1 (text starts with "📊") |
| 17 | generateDailyBriefing writes R7BriefingHistory row | 2 (row created + briefingText matches) |
| 18 | handleOwnerMessage "brief me" returns the briefing | 3 (responseSent + response contains "📊" + R7BriefingHistory row created) |
| 19 | Daily briefing cron sends to all active R7 tenants | 3 (briefingsSent > 0 + R7BriefingHistory rows created + Tenant.r7LastBriefingAt updated) |
| 20 | Daily briefing cron is idempotent (skips if sent within 12h) | 2 (first run sends, second run skips) |
| 21 | Cron requires R7_CRON_SECRET (401 if env var missing) | 2 (401 status + error message) |
| 22 | Cron with wrong secret returns 401 | 1 |
| 23 | HSM template fallback: briefing sent as template when outside 24h window | 2 (sendTemplateMessage called + template name matches) |

Total: ~50 assertions.

---

## CRITICAL — Do Not

1. **Do NOT use expensive LLMs for the daily briefing.** Use Gemini 2.5 Flash (the cheapest). The briefing is sent every day to every R7 tenant — cost matters. Complex queries (Phase 2) use Claude Sonnet; the briefing does not.
2. **Do NOT send the briefing more than once per day.** The cron checks `Tenant.r7LastBriefingAt` — if it was sent within the last 12 hours, skip. The owner can also request "brief me" on demand, but the cron only runs once.
3. **Do NOT include customer phone numbers in the briefing without redaction.** Show "Priya S. (+91****6543)" not the full number. The briefing is sent via WhatsApp — the owner's phone might be shared or visible.
4. **Do NOT forget the HSM template fallback.** If the owner hasn't messaged in 24 hours, WhatsApp requires an HSM template. The briefing must be sent as a template first, then the full briefing text is sent as a follow-up after the owner taps "View Briefing".
5. **Do NOT break Phase 1A's conversation manager.** The briefing handler replaces the stub — the rest of the conversation manager (intent detection, routing, state updates) is unchanged.

---

## NEXT PHASE HANDOFF

Phase 2 (Query + Command Execution) depends on:
- R7 Context Builder (Phase 1B) — the query handler uses the context to answer questions
- R7 Conversation Manager (Phase 1A) — the command handler routes commands to the Copilot's tool catalogue

Phase 2 will:
1. Build the query handler (answers owner questions by querying the context + vertical ERP)
2. Build the command handler (parses commands + executes via the Copilot's 50+ tools)
3. Build the insight handler (runs analytics queries + formats as rich WhatsApp messages)
4. Enhance the owner-command-parser.ts (add new intents: compliance, competitor, staff)
5. Handle the briefing action buttons (r7_action:reorder, r7_action:khaata_remind, etc.)

---

**END OF PHASE 1B PROMPT**
