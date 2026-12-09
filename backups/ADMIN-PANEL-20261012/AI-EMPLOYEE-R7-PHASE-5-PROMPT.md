# R7 Personal Assistant — Phase 5 Implementation Prompt
## Learning + Compliance Tracking + Staff Coordination + Competitor Monitoring

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R7-PERSONAL-ASSISTANT-PRD.md` — read sections 3.6 (Learning from Owner Behavior), 3.7 (Competitor Price Monitoring), 3.8 (Compliance Tracking), 3.9 (Staff Coordination) before starting.
> **Previous phases:** Phase 1A-1B built the conversation foundation + briefing. Phase 2 built query/command/insight. Phase 3 built proactive detection + orchestration. Phase 4 built voice + document understanding. This phase makes R7 smart (learning), compliant (compliance tracking), coordinated (staff), and competitive (competitor monitoring).
> **Estimated effort:** 2-3 weeks, ~1,500 LOC, ~50 test assertions.
> **Goal:** After this phase, R7 learns from the owner's behavior (personalizes the briefing), tracks compliance deadlines (GST, FSSAI, TDS, etc.), coordinates staff (shift reminders, leave requests), and monitors competitor prices.

---

## MISSION

R7 is now reactive (answers questions, executes commands) + proactive (detects problems, alerts the owner). But it's not learning — every day it sends the same briefing format, the same alerts, the same suggestions. This phase makes R7 adapt to the owner's behavior: items the owner ignores get suppressed, items the owner acts on get prioritized. It also adds 3 new capability areas: compliance tracking (regulatory deadlines), staff coordination (shift/leave/schedule), and competitor monitoring (price comparison).

---

## STEP 1 — Schema Changes

Add 3 new Prisma models:

```prisma
// ─── R7 Phase 5 — Owner Preferences (learning from behavior) ─────────────
model R7OwnerPreferences {
  id                  String   @id @default(cuid())
  tenantId            String   @unique
  preferredLanguage   String   @default("auto") // auto|en|hi|hinglish|ta|te|kn|mr|gu|bn|pa|ur|ml
  preferredBriefingHour Int    @default(9) // 0-23 (IST)
  voiceResponseEnabled Boolean @default(false) // owner prefers voice responses
  ignoredItems        String?  // JSON array: ["festival_promo", "competitor_price"] — briefing items the owner ignores
  preferredItems      String?  // JSON array: ["stock_alert", "khaata_overdue"] — items the owner always acts on
  approvalRates       String?  // JSON: { "broadcast.create": 0.3, "reorder": 0.8, ... } — per-action approval rate
  activeHoursJson     String?  // JSON: { "morning": 0.8, "afternoon": 0.3, "evening": 0.6, "night": 0.1 } — when the owner is most responsive
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
}

// ─── R7 Phase 5 — Compliance Tracker ─────────────────────────────────────
model R7ComplianceTracker {
  id              String   @id @default(cuid())
  tenantId        String
  complianceType  String   // gst_return | fssai_renewal | trade_license | tds_payment | pf_esi | professional_tax | drug_license | rera_quarterly
  dueDate         DateTime
  status          String   @default("pending") // pending | filed | overdue
  preFilledDataJson String? // JSON: pre-filled form data (e.g. GSTR-3B values)
  filedAt         DateTime?
  filedBy         String?  // userId who filed
  reminderSentAt  DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId, dueDate])
  @@index([tenantId, status])
}

// ─── R7 Phase 5 — Competitor Price Snapshot ─────────────────────────────
model R7CompetitorPrice {
  id              String   @id @default(cuid())
  tenantId        String
  productName     String
  competitorPrice Float
  ownerPrice      Float
  priceDiff       Float   // competitorPrice - ownerPrice (negative = owner is cheaper)
  source          String?  // "web_search" | "marketplace" | "manual"
  city            String?
  createdAt       DateTime @default(now())

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId, productName])
  @@index([tenantId, createdAt])
}
```

Add relations to Tenant: `r7OwnerPreferences R7OwnerPreferences?` + `r7ComplianceTrackers R7ComplianceTracker[]` + `r7CompetitorPrices R7CompetitorPrice[]`.

Run `bun run db:push`.

---

## STEP 2 — Learning Service (`src/lib/r7-assistant/learning-service.ts`)

### 2.1 Track owner behavior

Every time the owner interacts with R7, track:

```typescript
export async function trackOwnerAction(tenantId: string, action: {
  type: string        // "briefing_acknowledged" | "alert_acted" | "alert_ignored" | "proposal_approved" | "proposal_rejected" | "query_asked"
  itemType?: string   // "stock_alert" | "khaata_overdue" | "festival_promo" | "competitor_price" (the briefing/proposal item type)
  actionId?: string   // the specific action (e.g. "reorder", "broadcast.create")
  timestamp: Date
}): Promise<void>
```

Write an `AiActionLog` row with `roleId: "R7"`, `eventType: action.type`, `metadata: JSON.stringify({ itemType, actionId })`.

### 2.2 Compute preferences (daily)

```typescript
export async function computeOwnerPreferences(tenantId: string): Promise<void>
```

Runs daily (as part of the briefing cron or a separate daily cron). Analyzes the last 30 days of `AiActionLog` rows:

1. **Ignored items** — count how many times each briefing item type appeared in a briefing + the owner did NOT take an action. If an item type has >5 appearances + <20% action rate → add to `R7OwnerPreferences.ignoredItems`.
2. **Preferred items** — item types with >80% action rate → add to `preferredItems`.
3. **Approval rates** — for each action type (broadcast.create, reorder, etc.), compute the approval rate = approved / (approved + rejected). Store in `R7OwnerPreferences.approvalRates` JSON.
4. **Active hours** — count the owner's WhatsApp messages by hour bucket (morning 6-12, afternoon 12-18, evening 18-24, night 0-6). Store the distribution in `activeHoursJson`.
5. **Preferred language** — check the owner's most recent 50 messages. If >70% are in a non-English language, set `preferredLanguage` to that language (overrides the auto-detection).

### 2.3 Personalize the briefing

In Phase 1B's `briefing-generator.ts`, before generating the briefing:

```typescript
const preferences = await db.r7OwnerPreferences.findUnique({ where: { tenantId } })
const ignoredItems = preferences?.ignoredItems ? JSON.parse(preferences.ignoredItems) : []
const preferredItems = preferences?.preferredItems ? JSON.parse(preferences.preferredItems) : []

// Pass to the LLM: "The owner ignores these item types: {ignoredItems}. Prioritize these: {preferredItems}."
// The LLM adjusts the briefing accordingly.
```

### 2.4 Suppress low-approval proposals

In Phase 3's `proactive-detector.ts`, before generating a proposal:

```typescript
const preferences = await db.r7OwnerPreferences.findUnique({ where: { tenantId } })
const approvalRates = preferences?.approvalRates ? JSON.parse(preferences.approvalRates) : {}

const actionType = problem.type // e.g. "festival_promo"
const approvalRate = approvalRates[actionType] ?? 1.0 // default: allow

if (approvalRate < 0.1) {
  // The owner approves <10% of this action type → suppress (don't generate the proposal)
  // Instead, include it in the monthly summary: "I stopped suggesting {actionType} because you've rejected {N} in a row."
  return null // skip this problem
}
```

---

## STEP 3 — Compliance Tracker (`src/lib/r7-assistant/compliance-tracker.ts`)

### 3.1 Seed compliance items

When R7 is activated for a tenant (or when a new compliance item is detected), create `R7ComplianceTracker` rows:

```typescript
export async function seedComplianceItems(tenantId: string, businessType: string): Promise<void>
```

| Compliance type | Frequency | Due date computation | Verticals |
|---|---|---|---|
| `gst_return` | Monthly (GSTR-3B due on 20th) | Next 20th of the current month | All (with GSTIN) |
| `tds_payment` | Quarterly (by 7th of next quarter) | Next quarter 7th | MSME, Coaching (with payroll) |
| `pf_esi_payment` | Monthly (by 15th) | Next 15th | MSME, Coaching (with PF/ESI) |
| `fssai_renewal` | Annual (or 5-yearly) | `Tenant.gstConfigJson` → fssaiExpiryDate | Medical/Pharmacy, Restaurant, Retail (food) |
| `trade_license` | Annual | Configurable (stored in `R7ComplianceTracker` with the tenant's trade license expiry) | All |
| `drug_license` | Annual | Pharmacy-specific (stored in tenant config) | Medical/Pharmacy |
| `rera_quarterly` | Quarterly | Next quarter end | Real Estate |
| `professional_tax` | Annual/Semi-annual | Configurable | All (with staff) |

### 3.2 Check compliance status

```typescript
export async function checkComplianceStatus(tenantId: string): Promise<R7ComplianceItem[]>
```

Returns all compliance items with their status:
- `pending` — not yet filed, due date in the future
- `overdue` — past the due date, not filed
- `filed` — filed (filedAt set)

### 3.3 Mark as filed

```typescript
export async function markComplianceFiled(tenantId: string, complianceId: string, filedBy: string): Promise<void>
```

Sets `status="filed"`, `filedAt=now()`, `filedBy=userId`. Then seeds the NEXT compliance item (e.g. if GSTR-3B for October is filed, create GSTR-3B for November due on the 20th).

### 3.4 Wire into the briefing + proactive detection

In Phase 1B's briefing generator, include compliance items due within 7 days:

```
📋 TODO:
- GSTR-3B due Friday (in 3 days). I've pre-filled it — review + file.
- FSSAI license expires in 28 days. Start renewal process.
```

In Phase 3's `detectComplianceDeadline` (which was a stub in Phase 3), replace with the real compliance tracker query:

```typescript
async function detectComplianceDeadline(tenantId: string): Promise<R7Problem[]> {
  const items = await db.r7ComplianceTracker.findMany({
    where: {
      tenantId,
      status: "pending",
      dueDate: { lte: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) } // due within 7 days
    }
  })
  return items.map(item => ({
    type: "compliance_deadline",
    severity: daysUntil(item.dueDate) <= 3 ? "high" : "medium",
    message: `📋 ${item.complianceType.replace("_", " ")} is due on ${item.dueDate.toLocaleDateString()}. I've pre-filled the form — review + file.`,
    alertText: item.complianceType,
    actionButton: { label: "Review", action: `r7_action:compliance_review:${item.id}` },
    actionData: { complianceId: item.id },
    targetRoleId: "R6",
    eventPayload: { complianceType: item.complianceType, dueDate: item.dueDate },
  }))
}
```

---

## STEP 4 — Staff Coordinator (`src/lib/r7-assistant/staff-coordinator.ts`)

### 4.1 Send shift reminders

```typescript
export async function sendShiftReminders(tenantId: string): Promise<{ sent: number; failed: number }>
```

For each staff member with a shift today (from `StaffSchedule` / `SalonStaff` / `RestStaffShift` / `CoachFaculty`):

1. Find the staff member's shift start time.
2. If the shift starts within the next 2 hours AND no reminder was sent today (check `AiActionLog`):
   - Send a WhatsApp message to the staff member's phone: "Hi {name}, your shift starts at {time} today at {businessName}. See you there! 🙏"
   - Write an `AiActionLog` row (eventType="staff_reminder_sent").

### 4.2 Handle leave requests

When a staff member sends a WhatsApp message like "leave request for Friday" or "I need Friday off":

1. R7 detects this is from a staff member's phone (not the owner's phone, not a customer's phone) — route to R7's staff handler.
2. Parse the leave request: date, reason (optional).
3. Send a WhatsApp message to the owner: "👨‍🔧 {Staff} requested leave for {date}. Reason: {reason}. [Approve] [Reject]"
4. Owner taps "Approve" → R7:
   - Updates the staff schedule (marks the staff as on leave for that date).
   - Sends a WhatsApp to the staff: "✅ Your leave for {date} is approved. {Owner} has been informed."
   - If the staff had appointments/bookings on that date, alert the owner: "⚠️ {Staff} had {N} appointments on {date}. Need to reassign or cancel."
5. Owner taps "Reject" → R7:
   - Sends a WhatsApp to the staff: "❌ Your leave request for {date} was not approved. Please contact {Owner}."

### 4.3 Broadcast schedule

```typescript
export async function broadcastWeeklySchedule(tenantId: string): Promise<{ sent: number }>
```

When the owner says "send this week's schedule to all staff":
1. Load the staff schedule for the week (from the vertical's staff table).
2. For each staff member, send a personalized WhatsApp: "Hi {name}, here's your schedule for this week:\n\nMonday: 10 AM - 6 PM\nTuesday: 10 AM - 6 PM\nWednesday: OFF\n..."

### 4.4 Staff performance summary

In the Monday briefing, include a staff performance summary:

```
👨‍🔧 Staff Performance (last week):
1. Priya — 23 appointments, 4.8/5 rating, ₹12,000 revenue
2. Rajesh — 18 appointments, 4.5/5 rating, ₹9,500 revenue
3. Anita — 15 appointments, 4.2/5 rating, ₹7,200 revenue
```

This is computed per vertical (salon uses `SalonAppointment` + `SalonFeedback`; coaching uses `CoachingAttendance`; restaurant uses `RestStaffShift` + `RestOrder`; etc.).

---

## STEP 5 — Competitor Price Monitor (`src/lib/r7-assistant/competitor-monitor.ts`)

### 5.1 Periodic scan

```typescript
export async function scanCompetitorPrices(tenantId: string): Promise<{ productsChecked: number; priceChanges: number }>
```

Runs weekly (via a cron or triggered by the owner "check competitor prices"):

1. Load the tenant's top 20 products (by sales volume from `OrderEvent` or `InventoryItem`).
2. For each product, search for competitor prices:
   - For kirana/retail: use the z-ai-web-dev-sdk web search skill to find the product on online grocery platforms (BigBasket, Grofers, Amazon Pantry) + extract the price.
   - For electronics: search on Amazon, Flipkart, Croma.
   - For pharmacy: search on 1mg, Apollo Pharmacy, Netmeds.
3. Compare the owner's price with the competitor's price.
4. Create `R7CompetitorPrice` rows (one per product per scan).
5. Alert the owner if:
   - Owner's price is >10% above the competitor → "Your {product} is priced ₹{X} above the market average. Consider lowering to ₹{Y}."
   - Owner's price is >10% below the competitor → "Your {product} is priced ₹{X} below the market. You could raise to ₹{Y} and still be competitive."

### 5.2 Market trend alert

After the scan, include a market trend summary in the next briefing:

```
📈 Market Trends (weekly):
- Onion prices up 20% in your area this week
- Your Basmati Rice is ₹5/kg below the market average
- Cooking oil prices stable
```

### 5.3 Cron endpoint

```
GET/POST /api/v1/cron/r7-competitor-scan?secret=R7_CRON_SECRET
```

Runs weekly (e.g. every Monday at 8 AM IST, before the daily briefing at 9 AM).

---

## STEP 6 — Tests

Create `tests/r7-phase-5.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | R7OwnerPreferences model accessible via Prisma | 2 (create + read) |
| 2 | R7ComplianceTracker model accessible via Prisma | 2 |
| 3 | R7CompetitorPrice model accessible via Prisma | 2 |
| 4 | trackOwnerAction writes AiActionLog row | 2 (row created + roleId="R7") |
| 5 | computeOwnerPreferences computes ignored items (item with <20% action rate) | 3 (ignoredItems includes the item + preferredItems excludes it + approvalRates computed) |
| 6 | computeOwnerPreferences computes preferred items (item with >80% action rate) | 2 (preferredItems includes + ignoredItems excludes) |
| 7 | computeOwnerPreferences computes approval rates per action | 2 (approvalRates JSON + has "reorder" key with correct rate) |
| 8 | computeOwnerPreferences detects active hours | 2 (activeHoursJson + morning has highest score if owner messages mostly in morning) |
| 9 | Briefing personalization: ignored items suppressed | 2 (briefing text does NOT contain the ignored item type) |
| 10 | Briefing personalization: preferred items prioritized | 2 (briefing text contains the preferred item type early) |
| 11 | Low-approval proposals suppressed (approval rate <10%) | 2 (proposal NOT created + problem returns null) |
| 12 | seedComplianceItems creates GST return entries for retail tenant | 3 (R7ComplianceTracker rows created + complianceType="gst_return" + dueDate is the 20th of the current month) |
| 13 | seedComplianceItems creates FSSAI renewal for pharmacy | 2 (complianceType="fssai_renewal" + dueDate set) |
| 14 | seedComplianceItems creates RERA quarterly for real estate | 2 (complianceType="rera_quarterly") |
| 15 | checkComplianceStatus returns pending items | 2 (array + items have status="pending") |
| 16 | markComplianceFiled sets status + filedAt + seeds next item | 3 (status="filed" + filedAt set + next item created) |
| 17 | detectComplianceDeadline (Phase 3 stub replaced) finds items due within 7 days | 2 (array + message contains compliance type) |
| 18 | sendShiftReminders sends WhatsApp to staff with shifts today | 2 (WhatsApp sent + AiActionLog written) |
| 19 | Leave request: staff sends "leave request for Friday" → owner notified | 3 (message to owner + contains staff name + buttons [Approve][Reject]) |
| 20 | Leave request approved: staff notified + schedule updated | 3 (WhatsApp to staff + schedule updated + confirmation to owner) |
| 21 | Leave request rejected: staff notified | 2 (WhatsApp to staff + contains "not approved") |
| 22 | broadcastWeeklySchedule sends personalized schedules to all staff | 2 (N messages sent + each message contains the staff member's name) |
| 23 | Staff performance summary in Monday briefing | 2 (briefing contains "Staff Performance" + lists staff with metrics) |
| 24 | scanCompetitorPrices creates R7CompetitorPrice rows | 3 (rows created + has competitorPrice + has ownerPrice) |
| 25 | Competitor price alert: owner above market → alert sent | 2 (message contains "above market" + suggests lowering price) |
| 26 | Competitor price alert: owner below market → alert sent | 2 (message contains "below market" + suggests raising price) |
| 27 | Competitor scan cron requires R7_CRON_SECRET | 2 (401 if missing + 401 if wrong) |
| 28 | Learning service: 30 days of data → preferences computed | 2 (R7OwnerPreferences row updated + has ignoredItems/preferredItems) |

Total: ~50 assertions.

---

## CRITICAL — Do Not

1. **Do NOT suppress proposals too aggressively.** The threshold for suppression is approval rate <10% over 30 days (minimum 5 occurrences). If a proposal type has only 2 occurrences, don't suppress yet (not enough data).
2. **Do NOT auto-file compliance items.** R7 pre-fills the forms + reminds the owner, but the owner must review + file. R7 never files GST returns or compliance documents without explicit owner action.
3. **Do NOT send staff shift reminders outside business hours.** Only send reminders during the staff member's waking hours (7 AM - 9 PM IST). If a shift starts at 6 AM, send the reminder at 4 AM (2h before) only if the staff member's previous WhatsApp activity shows they're awake that early (from the learning service). Otherwise, send at 7 AM with "Your shift starts at 6 AM — you're late!"
4. **Do NOT share competitor price data with the competitor.** The competitor price data is for the owner's eyes only. R7 does NOT send competitor prices to customers or staff.
5. **Do NOT modify the owner's preferences without their knowledge.** The learning service updates `R7OwnerPreferences` automatically, but the owner can see + override the preferences in the dashboard (Phase 6). Include a monthly summary: "I've adjusted your briefing based on what you've been reading + ignoring. View my learning in the dashboard → R7 Assistant → Learning."

---

## NEXT PHASE HANDOFF

Phase 6 (Dashboard + ROI + Polish) depends on:
- All prior phases (the dashboard surfaces everything: briefings, actions, learning, compliance, staff, competitor, ROI)
- R7OwnerPreferences (Phase 5) — the dashboard's Learning tab shows preferences
- R7ComplianceTracker (Phase 5) — the dashboard's Compliance tab shows items
- R7CompetitorPrice (Phase 5) — the dashboard's Competitor tab shows price comparisons
- R7BriefingHistory (Phase 1B) — the dashboard's Briefing History tab shows past briefings

Phase 6 will:
1. Build the R7 dashboard tab (overview, briefing history, action log, learning, compliance, competitor, ROI)
2. Build the R7 chat surface (owner can chat with R7 from the dashboard)
3. Build the ROI dashboard (per-action cost + value + net ROI)
4. Add multilingual polish (12 languages + Hinglish)
5. Add A/B testing (reuse R1's ab-testing.ts)
6. Handle edge cases (owner doesn't reply, multiple owners, etc.)

---

**END OF PHASE 5 PROMPT**
