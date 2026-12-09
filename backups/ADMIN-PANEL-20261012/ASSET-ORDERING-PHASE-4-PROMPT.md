# ASSET Ordering Flow — Phase 4 Implementation Prompt
## Compliance + Grievance SLA + Place of Supply + E-Invoice + RTO Scoring + AI Recovery + AI Triage

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/ASSET-ORDERING-FLOW-PRD.md` — read sections 4.11, 4.12, 4.15 before starting.
> **Source Research:** `/home/z/my-project/ENTERPRISE_ORDERING_FLOW_RESEARCH.md` — read sections 5 (India-specific), 6 (refund policies) before starting.
> **Previous phase:** Phase 3 (promotions + reviews + reorder + support). Read Phase 3's worklog entry first.
> **Estimated effort:** 8-12 weeks, ~3,500 LOC, ~71 test assertions.
> **Goal:** Build the compliance + intelligence layer — grievance SLA dashboard with auto-escalation, full place-of-supply engine per vertical, e-invoice (IRN + QR) for B2B orders, enhanced RTO risk scoring, abandoned cart recovery via WhatsApp AI, and AI-assisted grievance triage.

---

## MISSION

After Phase 3, the ordering flow has coupons, reviews, reorder, abandoned cart capture. But:
- No grievance system (mandatory per Consumer Protection E-Commerce Rules 2020 — every online seller must have a grievance officer + track complaints with 48h acknowledgement + 30d resolution SLA)
- The grievance officer config exists (Phase 1A created `GrievanceOfficer` model) but there's no `Grievance` model (actual complaints) — consumers can't file grievances
- The place-of-supply engine is basic (Phase 1C uses simple `tenant.state == customer.state` — but per-vertical rules differ: restaurant = restaurant location, kirana = delivery address, salon = service location, etc.)
- No e-invoice (IRN + QR) for B2B orders ≥ ₹50,000 (legal mandate — non-compliance = penalty)
- RTO risk scoring is basic (Phase 2 has simple 3-RTO-count — but should factor in account age, phone changes, order patterns)
- Abandoned carts are captured (Phase 3) but no recovery (no WhatsApp AI messages sent)
- No AI-assisted grievance triage (grievance officer manually reads + categorizes every complaint)

This phase builds all of that. After this phase, the ASSET marketplace is legally compliant in India: consumers can file grievances, officers must acknowledge within 48h + resolve within 30d (auto-escalation if breach), GST is computed correctly per vertical's place-of-supply rules, B2B orders get e-invoice with IRN, high-risk RTO consumers are blocked from COD, abandoned carts get WhatsApp recovery messages, and AI helps triage grievances.

---

## CONTEXT — Files to Read FIRST (mandatory)

1. **PRD §4.11** — Grievance Officer + Compliance (Grievance model, SLA, display rules)
2. **PRD §4.12** — Vertical-Specific Adaptations (per-vertical refund policies, delivery, GST, preparation times)
3. **PRD §4.15** — Compliance Checklist (15 items per Consumer Protection E-Commerce Rules 2020)
4. **PRD Appendix B** — GST Place of Supply Rules per Vertical (12-row matrix)
5. **Research §5** — India-Specific Commerce Requirements (GST, Consumer Protection, RTO, COD, ONDC)
6. **`/home/z/my-project/prisma/schema.prisma`** — existing `GrievanceOfficer` model (Phase 1A), `UniversalInvoice` (with `eInvoiceData` field), `MarketplaceOrder` (Phase 1B), `OrderReturn` + `OrderRefund` (Phase 2), `AbandonedCart` (Phase 3)
7. **`/home/z/my-project/src/lib/order-invoice-service.ts`** — Phase 1C (basic place of supply — replace with full engine)
8. **`/home/z/my-project/src/lib/rto-service.ts`** — Phase 2 (basic RTO scoring — enhance)
9. **`/home/z/my-project/src/lib/abandoned-cart-service.ts`** — Phase 3 (capture — add recovery)
10. **`/home/z/my-project/src/lib/ai.ts`** — existing AI (ZAI SDK — for AI triage + recovery messages)
11. **`/home/z/my-project/src/lib/whatsapp-service.ts`** (or similar) — WhatsApp Business API for recovery messages
12. **`/home/z/my-project/src/app/admin/layout.tsx`** — admin sidebar (add "Grievances" + "Compliance" entries)

---

## PREREQUISITES

- Phase 1A + 1B + 1C + 2 + 3 complete
- `GrievanceOfficer` model exists (Phase 1A)
- `UniversalInvoice` model with `eInvoiceData` field exists
- `AbandonedCart` model exists (Phase 3)
- AI (ZAI SDK) + WhatsApp Business API available
- Dev server running on port 3000
- All prior tests pass

```bash
cd /home/z/my-project
bun run lint
bun run db:push
# Verify Phase 1-3 tests pass
bun tests/order-service.test.ts && bun tests/promo-service.test.ts && bun tests/reviews-service.test.ts
```

---

## STEP 1 — New Prisma Models

### 1.1 Grievance model

```prisma
model Grievance {
  id              String   @id @default(cuid())
  tenantId        String
  consumerId      String?
  consumerName    String
  consumerPhone   String
  consumerEmail   String?
  orderId         String?  // FK to MarketplaceOrder (nullable — some grievances aren't order-specific)
  category        String   // product_quality|delivery_delay|refund_dispute|rude_staff|wrong_product|damaged|other
  description     String
  attachmentUrls  String?  // JSON array
  status          String   @default("open") // open|acknowledged|in_progress|resolved|rejected|escalated
  grievanceOfficerId String? // AdminUser.id or GrievanceOfficer.id of the person handling
  acknowledgedAt  DateTime?
  acknowledgedBy  String?
  resolutionNotes String?
  resolvedAt      DateTime?
  escalatedAt     DateTime? // auto-escalate at 24h if not acknowledged, 25d if not resolved
  escalationReason String?
  slaBreachAcknowledged Boolean @default(false) // 48h SLA breached
  slaBreachResolved Boolean @default(false) // 30d SLA breached
  aiTriageResult  String?  // JSON: { category, priority, sentiment, suggestedResolution, similarGrievances }
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  order           MarketplaceOrder? @relation(fields: [orderId], references: [id])
  tenant          Tenant            @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId])
  @@index([status])
  @@index([createdAt])
  @@index([orderId])
}
```

### 1.2 TenantEInvoiceConfig model

```prisma
model TenantEInvoiceConfig {
  id              String   @id @default(cuid())
  tenantId        String  @unique
  nicUsername     String  // NIC IRP portal username
  nicPasswordEncrypted String? // AES-256-GCM encrypted
  dscPath         String? // Digital Signature Certificate file path
  dscPasswordEncrypted String?
  sandboxMode     Boolean  @default(true) // sandbox: https://einvoice.nic.in/api, prod: https://einvoice1.cbic.gov.in
  isActive        Boolean  @default(false)
  lastSyncAt      DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
}
```

Add reverse relations:
```prisma
// Tenant
  grievances        Grievance[]
  eInvoiceConfig    TenantEInvoiceConfig?

// MarketplaceOrder
  grievance         Grievance?
```

Run: `bun run db:push`

---

## STEP 2 — Grievance Service

**New file:** `src/lib/grievance-service.ts`

### Functions:

```typescript
// Consumer files a grievance (via ASSET app or storefront)
export async function fileGrievance(params: {
  consumerId?: string
  tenantId: string
  consumerName: string
  consumerPhone: string
  consumerEmail?: string
  orderId?: string
  category: string
  description: string
  attachmentUrls?: string[]
}): Promise<Grievance>

// List grievances for a tenant (merchant view)
export async function listGrievances(tenantId: string, filters: {
  status?: string
  category?: string
  slaBreach?: boolean
}, pagination: { limit: number; offset: number }): Promise<{ rows: Grievance[]; total: number }>

// List ALL grievances (admin view — across all tenants)
export async function listAllGrievances(filters: {
  tenantId?: string
  status?: string
  category?: string
  slaBreach?: boolean
  escalated?: boolean
}, pagination: { limit: number; offset: number }): Promise<{ rows: Grievance[]; total: number }>

// Get grievance detail
export async function getGrievance(tenantId: string, grievanceId: string): Promise<Grievance | null>

// Grievance officer acknowledges (starts 30d resolution SLA)
export async function acknowledgeGrievance(tenantId: string, grievanceId: string, actorUserId: string): Promise<void>

// Resolve grievance
export async function resolveGrievance(tenantId: string, grievanceId: string, resolutionNotes: string, actorUserId: string): Promise<void>

// Reject grievance (consumer can escalate to MindStack admin)
export async function rejectGrievance(tenantId: string, grievanceId: string, reason: string, actorUserId: string): Promise<void>

// Escalate grievance (auto at 24h/25d, or manual by admin)
export async function escalateGrievance(grievanceId: string, reason: string): Promise<void>

// Compute SLA status for a grievance
export async function computeSlaStatus(grievanceId: string): Promise<{
  acknowledgedWithinSla: boolean
  resolvedWithinSla: boolean
  timeToAcknowledgeHours?: number
  timeToResolveDays?: number
  ackBreachInHours?: number // negative if already breached
  resolveBreachInDays?: number
}>

// Get SLA dashboard for a tenant
export async function getSlaDashboard(tenantId: string): Promise<{
  open: number
  acknowledged: number
  inProgress: number
  resolved: number
  rejected: number
  escalated: number
  slaBreaches: { ack: number; resolve: number }
  avgAckTimeHours: number
  avgResolveTimeDays: number
}>

// Get platform SLA dashboard (admin — all tenants)
export async function getPlatformSlaDashboard(): Promise<{
  perTenant: Array<{
    tenantId: string
    tenantName: string
    open: number
    resolved: number
    slaBreaches: number
    slaCompliancePct: number
  }>
  totalOpen: number
  totalResolved: number
  totalEscalated: number
  avgSlaCompliancePct: number
}>

// Assign grievance to a specific officer
export async function assignGrievanceOfficer(tenantId: string, grievanceId: string, officerId: string): Promise<void>
```

---

## STEP 3 — Grievance SLA Auto-Escalation Cron

**Add to scheduler:**

### Every 1 hour: `autoEscalateGrievances()`

```typescript
export async function autoEscalateGrievances(): Promise<{ escalated: number }>
```

Logic:
1. Find grievances with `status = "open"` + `createdAt < now - 24h` + `acknowledgedAt IS NULL`
   - For each: call `escalateGrievance(grievance.id, "24h acknowledgement SLA breached")`
   - Set `slaBreachAcknowledged = true`
   - Notify MindStack admin (push + email)
2. Find grievances with `status = "acknowledged"` + `acknowledgedAt < now - 25d` + `resolvedAt IS NULL`
   - For each: call `escalateGrievance(grievance.id, "30d resolution SLA breach imminent")`
   - Set `slaBreachResolved = true`
   - Notify MindStack admin

### Every 1 hour: `updateSlaBreachFlags()`

```typescript
export async function updateSlaBreachFlags(): Promise<void>
```

Logic:
1. For grievances with `status = "open"` + `createdAt < now - 48h` + `acknowledgedAt IS NULL`:
   - Set `slaBreachAcknowledged = true`
2. For grievances with `status = "acknowledged"` + `acknowledgedAt < now - 30d` + `resolvedAt IS NULL`:
   - Set `slaBreachResolved = true`

---

## STEP 4 — Grievance API Routes

**Consumer routes under `src/app/api/v1/grievances/`:**

```
POST   /                              — file grievance (body: { category, description, attachmentUrls, orderId? })
GET    /                              — list my grievances (consumer-scoped)
GET    /:id                          — grievance detail
```

**Merchant routes under `src/app/api/v1/grievances/`:**

```
GET    /                              — list tenant's grievances (with filters)
GET    /:id                          — detail
POST   /:id/acknowledge              — acknowledge (body: {})
POST   /:id/resolve                   — resolve (body: { resolutionNotes })
POST   /:id/reject                   — reject (body: { reason })
POST   /:id/assign                   — assign officer (body: { officerId })
```

**Admin routes under `src/app/api/v1/admin/grievances/`:**

```
GET    /                              — list all grievances (with filters: tenantId, status, escalated)
GET    /:id                          — detail
POST   /:id/escalate                 — manual escalate (body: { reason })
GET    /sla-dashboard                — platform SLA dashboard
```

---

## STEP 5 — Grievance UI (merchant dashboard)

**Add to** `src/components/dashboard/tabs/asset-tab.tsx` (new "Grievances" sub-tab):

1. **SLA dashboard cards:**
   - Open (count)
   - Acknowledged (count)
   - In Progress (count)
   - Resolved (count)
   - Escalated (count, red if > 0)
   - SLA breaches (ack + resolve, red if > 0)
   - Avg acknowledgement time (hours)
   - Avg resolution time (days)
2. **Grievances table:**
   - Columns: #, Consumer, Category, Order #, Status, Filed at, SLA status, Actions
   - SLA status badge: green (within SLA) / amber (< 4h to breach) / red (breached)
   - Click → grievance detail modal
3. **Grievance detail modal:**
   - Consumer info (name, phone, email)
   - Order link (if linked)
   - Description + attachments
   - SLA countdown: "Acknowledge within 4h 23m" (amber) or "SLA breached" (red)
   - Acknowledge button (if open)
   - Resolve form (if acknowledged)
   - Reject form (if open)
   - AI triage result (if available — category, priority, sentiment, suggested resolution)

---

## STEP 6 — Grievance UI (admin)

**New file:** `src/app/admin/grievances/page.tsx`

1. **Platform SLA dashboard:**
   - Total open, avg ack time, avg resolve time, SLA compliance %
   - Per-tenant breakdown table: tenant, open, resolved, SLA breaches, SLA compliance %
2. **Escalation queue:**
   - Grievances auto-escalated to MindStack admin (24h unacknowledged / 25d unresolved)
   - Red alert if any unhandled escalations
3. **All grievances table:**
   - Columns: #, Tenant, Consumer, Category, Status, SLA status, Filed at, Actions
   - Click → grievance detail page
4. **Manual escalation** button per grievance

**New file:** `src/app/admin/grievances/[id]/page.tsx` — full detail

**Add to admin sidebar:**
```typescript
{ label: "Grievances", href: "/admin/grievances", icon: AlertCircle, section: "grievances" }
```

---

## STEP 7 — Place-of-Supply Engine (full, per-vertical)

**New file:** `src/lib/place-of-supply-service.ts`

### Functions:

```typescript
// Determine place of supply for an order based on vertical-specific rules
export async function determinePlaceOfSupply(orderId: string): Promise<{
  state: string
  isInterState: boolean
  rule: string // description of the rule applied
}>
```

### Per-vertical rules (PRD Appendix B):

| Vertical | Place of supply | Rule |
|---|---|---|
| kirana (food) | Delivery address | Customer state |
| kirana (packaged) | Delivery address | Customer state |
| restaurant | Restaurant location | Tenant state (NOT delivery — food is consumed at restaurant or prepared there) |
| pharmacy | Delivery address | Customer state |
| salon (service) | Service location | Salon state (if at salon) or customer state (if at-home) |
| salon (product) | Delivery address | Customer state |
| electronics | Delivery address | Customer state |
| real_estate | Property location | Property state |
| auto_service | Service location | Tenant state |
| travel | Journey start / service location | Per itinerary |
| coaching | Student billing location | Customer state |
| agency | Service location | Tenant state |

```typescript
// Compute GST split based on place of supply
export async function computeGstSplit(orderId: string): Promise<{
  isIntraState: boolean
  cgstAmountPaise: number
  sgstAmountPaise: number
  igstAmountPaise: number
  totalTaxPaise: number
  placeOfSupplyState: string
  rule: string
}>

// Get GST rate for a listing
export async function getGstRateForListing(listingId: string): Promise<number>

// Check if intra-state (tenant state == place of supply state)
export function isIntraState(tenantState: string, placeOfSupplyState: string): boolean
```

### Update invoice generation:

**Update:** `src/lib/order-invoice-service.ts` (Phase 1C)

Replace the basic `tenant.state == customer.state` check with:
```typescript
const placeOfSupply = await determinePlaceOfSupply(orderId)
const gstSplit = await computeGstSplit(orderId)
// Use gstSplit.cgstAmountPaise + sgstAmountPaise (if intra-state) or gstSplit.igstAmountPaise (if inter-state)
```

---

## STEP 8 — E-Invoice (IRN + QR) Integration

**New file:** `src/lib/e-invoice-service.ts`

### Functions:

```typescript
// Check if e-invoice is required for an invoice (B2B + ≥ ₹50,000 + tenant has GSTIN)
export async function isEInvoiceRequired(invoiceId: string): Promise<{ required: boolean; reason?: string }>

// Generate IRN (Invoice Reference Number) by calling IRP API
export async function generateIrn(invoiceId: string): Promise<{
  irn: string
  ackNo: string
  ackDate: string
  signedQrCode: string
}>

// Cancel IRN (if invoice is cancelled)
export async function cancelIrn(invoiceId: string, reason: string): Promise<void>

// Get QR code from signed QR data
export async function getQrCode(invoiceId: string): Promise<{ qrCodeUrl: string }>
```

### generateIrn logic:

1. Check `isEInvoiceRequired` — B2B (customer has GSTIN) + grand total ≥ ₹50,000 + tenant has e-invoice config
2. Fetch `TenantEInvoiceConfig` (decrypt NIC password)
3. Build JSON payload per NIC schema:
   - Seller GSTIN, buyer GSTIN
   - Invoice number, date, value
   - Line items with HSN, GST rate, taxable value, CGST/SGST/IGST
   - Place of supply
4. Sign with DSC (digital signature certificate)
5. Call IRP API:
   - Sandbox: `https://einvoice.nic.in/api/v1/invoice/cancel` (or as per NIC docs)
   - Prod: `https://einvoice1.cbic.gov.in/...`
6. Parse response: IRN + AckNo + AckDate + SignedQRCode
7. Store in `UniversalInvoice.eInvoiceData` (JSON):
   ```json
   { "irn": "...", "ackNo": "...", "ackDate": "...", "signedQrCode": "..." }
   ```
8. Return the IRN details

### Auto-trigger:

In `order-invoice-service.generateInvoiceForOrder` (Phase 1C):
- After invoice creation, call `isEInvoiceRequired`
- If required + tenant has e-invoice config: call `generateIrn`
- If generation fails: log error, continue (invoice is still valid, IRN can be generated later)
- Notify admin if e-invoice required but config missing

---

## STEP 9 — E-Invoice API Routes

**Merchant routes under `src/app/api/v1/e-invoice/`:**

```
POST   /generate/:invoiceId          — generate IRN for an invoice
POST   /cancel/:invoiceId            — cancel IRN
GET    /qr/:invoiceId                — get QR code image
```

**Admin routes under `src/app/api/v1/admin/e-invoice/`:**

```
GET    /config                       — list tenant e-invoice configs
POST   /config                       — upsert tenant config
POST   /test/:tenantId               — test IRP connection
```

---

## STEP 10 — RTO Risk Scoring (enhanced)

**Update:** `src/lib/rto-service.ts` (Phase 2)

### Enhanced functions:

```typescript
// Enhanced RTO risk score (0-100)
export async function getRtoRiskScore(consumerId: string): Promise<{
  score: number
  category: "low" | "medium" | "high"
  breakdown: {
    base: number // 0
    rtoInLast90Days: number // +30 per RTO
    rtoInLast30Days: number // +20 per RTO
    noPrepaidOrders: number // +10 if only COD ever
    accountAgeDays: number // +5 if < 7 days
    phoneRecentlyChanged: number // +15 if phone changed in last 30 days
  }
}>

// Get RTO risk category
export async function getRtoRiskCategory(score: number): Promise<"low" | "medium" | "high">
// low: < 30, medium: 30-60, high: > 60

// Should prepaid be required (high risk → no COD)
export async function shouldRequirePrepaid(consumerId: string): Promise<boolean>

// Should additional verification be required (medium+ risk → OTP + address verification)
export async function shouldRequireAdditionalVerification(consumerId: string): Promise<boolean>

// Get RTO risk breakdown (for admin transparency)
export async function getRtoRiskBreakdown(consumerId: string): Promise<{ score: number; category: string; breakdown: any }>
```

### Update checkout flow:

**Update:** `src/lib/checkout-service.ts`

In `initiateCheckout`:
```typescript
if (paymentMethod === "cod") {
  const riskScore = await getRtoRiskScore(consumerId)
  if (riskScore.category === "high") {
    throw new Error("COD is not available for this account due to high RTO risk. Please pay online.")
  }
  if (riskScore.category === "medium") {
    // Require additional OTP verification
    await requireAdditionalVerification(consumerId)
  }
}
```

---

## STEP 11 — Abandoned Cart Recovery via WhatsApp AI

**Update:** `src/lib/abandoned-cart-service.ts` (Phase 3)

### New functions:

```typescript
// Send abandoned cart recovery WhatsApp message (AI-personalized)
export async function sendAbandonedCartRecoveryWhatsApp(abandonedCartId: string): Promise<{ sent: boolean }>

// Schedule recovery messages (cron — every 1 hour)
export async function scheduleRecoveryMessages(): Promise<{ sent: number }>
```

### scheduleRecoveryMessages logic:

1. For abandoned carts **1 hour old** (abandonedAt < now - 1h + > now - 2h) + status = "active":
   - Send push notification: "You left items in your cart at [store name]. Tap to complete your order: [link]"
2. For abandoned carts **24 hours old** + status = "active":
   - Send WhatsApp message (AI-personalized):
     - AI generates message based on: consumer's past order history, items in cart, store name
     - Example: "Hi Priya, you left Aashirvaad Atta (2kg) + Rice (1kg) in your cart at Sharma Kirana. Total ₹150. Tap to complete: [link]"
   - Set `recoveryChannel = "whatsapp"`
3. For abandoned carts **72 hours old** + status = "active" + tenant allows discount coupons:
   - Send WhatsApp with discount coupon:
     - "Hi Priya, complete your order at Sharma Kirana now and get 10% off! Use code COMEBACK10. Tap: [link]"
   - Auto-generate a one-time coupon (if tenant has configured abandoned cart recovery discount)
4. For abandoned carts **7 days old** + status = "active":
   - Mark as "expired"
   - No more recovery messages

### AI message generation:

Use ZAI SDK (`src/lib/ai.ts`):
```typescript
const prompt = `Generate a short, friendly WhatsApp message for abandoned cart recovery. Details:
- Consumer name: ${consumerName}
- Store: ${storefrontName}
- Items: ${itemsList}
- Total: ₹${totalAmount}
- Language: ${consumerPreferredLanguage || "English"}
The message should be personalized, mention the items + total, and include a call to action to complete the order. Keep it under 100 characters.`
const message = await generateChatCompletion(prompt)
```

---

## STEP 12 — AI-Assisted Grievance Triage

**New file:** `src/lib/ai-grievance-triage-service.ts`

### Functions:

```typescript
// AI analyzes a grievance + suggests category, priority, resolution
export async function triageGrievance(grievanceId: string): Promise<{
  suggestedCategory: string
  priority: "low" | "medium" | "high" | "urgent"
  sentiment: "angry" | "neutral" | "happy"
  suggestedResolution: string
  escalationRecommended: boolean
  similarGrievances: Array<{ grievanceId: string; similarity: number; resolution: string }>
}>
```

### triageGrievance logic:

1. Fetch grievance (description, category, consumer info, linked order if any)
2. Build AI prompt:
   ```
   Analyze this customer grievance for an e-commerce marketplace in India:
   - Description: ${description}
   - Category (customer-selected): ${category}
   - Order details: ${orderItemsAndStatus}
   - Consumer history: ${consumerOrderCount, pastGrievances}

   Suggest:
   1. Correct category (if customer selected "other")
   2. Priority (low/medium/high/urgent) based on urgency + severity
   3. Sentiment (angry/neutral/happy)
   4. Suggested resolution (based on policy + similar past cases)
   5. Should this be escalated? (true if urgent or high+angry)
   ```
3. Call ZAI SDK (`generateChatCompletion`)
4. Parse response → JSON
5. Find similar past grievances (text similarity on description + same category)
6. Store result in `Grievance.aiTriageResult` (JSON)
7. Return triage result

```typescript
// Find similar past grievances (for officer reference)
export async function getSimilarGrievances(grievanceId: string): Promise<Array<{
  grievanceId: string
  similarity: number
  resolution: string
  category: string
}>>

// AI suggests a resolution based on policy + past cases
export async function suggestResolution(grievanceId: string): Promise<string>
```

### Auto-trigger:

When a grievance is filed (`fileGrievance`):
```typescript
// After creating the grievance, run AI triage (async — don't block filing)
setImmediate(async () => {
  try {
    await triageGrievance(grievance.id)
  } catch (e) {
    console.error("AI triage failed:", e)
  }
})
```

---

## STEP 13 — Compliance Dashboard (admin)

**New file:** `src/app/admin/compliance/page.tsx`

1. **Grievance SLA compliance:**
   - % acknowledged < 48h (this month)
   - % resolved < 30d (this month)
   - Breaches this month (ack + resolve)
   - Per-tenant breakdown table

2. **E-invoice compliance:**
   - % B2B invoices with IRN generated
   - Failed IRN generations
   - Per-tenant config status (active/inactive)

3. **RTO rate:**
   - Overall RTO rate (% of delivered orders that RTO'd)
   - Per-tenant RTO rate
   - Per-pincode RTO rate
   - COD vs prepaid RTO comparison

4. **Consumer Protection Rules 2020 compliance checklist:**
   - Auto-check where possible:
     - ✅ Grievance officer designated (per tenant — check `GrievanceOfficer` exists)
     - ✅ Refund policy displayed on storefronts (check `AssetListing.refundPolicyId` set)
     - ✅ Country of origin displayed (check `AssetListing.countryOfOrigin` set)
     - ✅ Total price breakdown at checkout (check checkout flow)
     - ✅ Grievance SLA tracked (check `Grievance` model)
     - ✅ E-invoice for B2B ≥ ₹50,000 (check `UniversalInvoice.eInvoiceData`)
   - Manual check (admin marks as compliant/non-compliant):
     - Terms of service displayed
     - Privacy policy displayed
     - Returns & refunds policy page

5. **Per-tenant compliance score** (0-100)

**Add to admin sidebar:**
```typescript
{ label: "Compliance", href: "/admin/compliance", icon: ShieldCheck, section: "compliance" }
```

---

## STEP 14 — Tests

**New file:** `tests/grievance-service.test.ts` (~20 assertions)

1. `fileGrievance` — happy path (with + without order link)
2. `listGrievances` — filters by status, category
3. `listAllGrievances` — admin view, tenantId filter
4. `acknowledgeGrievance` — state transition (open → acknowledged) + starts 30d SLA
5. `resolveGrievance` — state transition (acknowledged → resolved)
6. `rejectGrievance` — state transition (open → rejected)
7. `escalateGrievance` — auto (24h/25d) + manual
8. `computeSlaStatus` — within SLA / breach imminent / breached
9. `getSlaDashboard` — counts + avg times
10. `getPlatformSlaDashboard` — per-tenant breakdown
11. `autoEscalateGrievances` — 24h unack → escalate, 25d unresolved → escalate
12. `updateSlaBreachFlags` — sets breach booleans

**New file:** `tests/place-of-supply.test.ts` (~15 assertions)

1. `determinePlaceOfSupply` — per vertical (test all 10 verticals):
   - kirana → delivery address (customer state)
   - restaurant → restaurant location (tenant state)
   - pharmacy → delivery address
   - salon service → service location
   - electronics → delivery address
   - etc.
2. `computeGstSplit` — intra-state (CGST+SGST) vs inter-state (IGST)
3. `isIntraState` — same state vs different state
4. Place-of-supply affects invoice GST split correctly

**New file:** `tests/e-invoice.test.ts` (~10 assertions)

1. `isEInvoiceRequired` — B2B + ≥ ₹50,000 + has GSTIN → true; B2C → false; < ₹50,000 → false
2. `generateIrn` — mock IRP API, returns IRN + ackNo + signedQrCode
3. `cancelIrn` — mock cancel
4. `getQrCode` — returns QR code URL
5. Auto-trigger in invoice generation (B2B + ≥ ₹50k → IRN auto-generated)
6. Tenant without e-invoice config → IRN not generated, admin notified

**New file:** `tests/rto-risk-scoring.test.ts` (~10 assertions)

1. `getRtoRiskScore` — base 0 + RTO history + account age + phone change
2. `getRtoRiskCategory` — low (<30) / medium (30-60) / high (>60)
3. `shouldRequirePrepaid` — high risk → true
4. `shouldRequireAdditionalVerification` — medium+ → true
5. Checkout blocks COD for high-risk consumer
6. Checkout requires additional OTP for medium-risk consumer
7. `getRtoRiskBreakdown` — shows all factors

**New file:** `tests/abandoned-cart-recovery.test.ts` (~8 assertions)

1. `sendAbandonedCartRecoveryWhatsApp` — AI message generation + WhatsApp send
2. `scheduleRecoveryMessages` — 1h push, 24h WhatsApp, 72h WhatsApp+coupon, 7d expired
3. Recovery channel tracked (push/whatsapp)
4. Expired carts not recovered

**New file:** `tests/ai-grievance-triage.test.ts` (~8 assertions)

1. `triageGrievance` — returns category + priority + sentiment + suggested resolution
2. `triageGrievance` — escalation recommended for urgent/angry
3. `getSimilarGrievances` — finds past grievances with same category + similar text
4. `suggestResolution` — AI generates resolution text
5. AI triage result stored in `Grievance.aiTriageResult`
6. Auto-trigger on filing (async)

---

## STEP 15 — Acceptance

```bash
cd /home/z/my-project
bun run db:push
bun run lint
bun tests/grievance-service.test.ts
bun tests/place-of-supply.test.ts
bun tests/e-invoice.test.ts
bun tests/rto-risk-scoring.test.ts
bun tests/abandoned-cart-recovery.test.ts
bun tests/ai-grievance-triage.test.ts
# All existing tests still pass (no regression)
# Dev server compiles
# E2E: consumer files grievance → officer acknowledges within 48h → resolves within 30d → SLA compliant
# E2E: grievance not acknowledged in 24h → auto-escalated to admin
# E2E: B2B order ≥ ₹50,000 → IRN generated → QR code on invoice
# E2E: high-risk RTO consumer → COD blocked at checkout
# E2E: cart abandoned → 24h later → WhatsApp recovery message sent (AI-personalized)
# E2E: grievance filed → AI triages → suggests category + resolution
# Agent Browser: /admin/grievances → SLA dashboard + escalation queue
# Agent Browser: /admin/compliance → compliance checklist + per-tenant stats
# Agent Browser: merchant dashboard → grievances sub-tab
```

---

## CRITICAL — DO NOT

- DO NOT build ONDC integration (that's Phase 5)
- DO NOT build the advanced pricing engine (that's Phase 5)
- DO NOT build loyalty integration (that's Phase 5)
- DO NOT build B2B bulk ordering (that's Phase 5)
- DO NOT build BNPL (that's Phase 5)
- DO NOT modify the existing `UniversalInvoice` model (only update `eInvoiceData` field)
- DO NOT skip the grievance SLA auto-escalation (it's mandatory per Consumer Protection Rules 2020 — non-compliance = penalty)
- DO NOT skip the place-of-supply engine (wrong GST = legal liability — restaurant food taxed at restaurant location, NOT delivery address)
- DO NOT skip e-invoice for B2B ≥ ₹50,000 (legal mandate — non-compliance = penalty)
- DO NOT skip RTO risk scoring for COD (high-risk consumers = financial loss)
- DO NOT store plaintext NIC passwords or DSC passwords (encrypt via credential-vault)
- DO NOT use `bun run build`

---

## NEXT PHASE HANDOFF

Phase 5 will build the scale layer. It depends on:
- All models + services from Phases 1-4
- `Grievance` model + SLA dashboard (this phase)
- Place-of-supply engine (this phase)
- E-invoice integration (this phase)
- Abandoned cart recovery (this phase)
- `ConsumerWallet` + `WalletTransaction` models (Phase 1A — schema only — service built in Phase 5)

Phase 5 will add:
- Consumer wallet service (store credit, refund to wallet, wallet payments — models from Phase 1A)
- ONDC Seller NP adapter (Beckn protocol)
- ONDC Buyer NP adapter (optional — ambitious)
- Dynamic pricing engine (time/weather/demand/inventory/day/holiday)
- Loyalty integration (tier-based discounts, earn/redeem points)
- Cross-vertical intelligence (recommendations)
- B2B bulk ordering (GSTIN, e-invoice, NET 30/60)
- BNPL (Razorpay Pay Later)

The next agent (Phase 5 implementer) should read this phase's worklog entry to understand what was built. The key artifacts:
- `src/lib/grievance-service.ts` — grievance filing + SLA + escalation
- `src/lib/place-of-supply-service.ts` — per-vertical GST place of supply
- `src/lib/e-invoice-service.ts` — IRN + QR code generation
- `src/lib/rto-service.ts` (enhanced) — RTO risk scoring with breakdown
- `src/lib/abandoned-cart-service.ts` (enhanced) — WhatsApp AI recovery
- `src/lib/ai-grievance-triage-service.ts` — AI triage of grievances
- Admin grievances UI + compliance dashboard
- Merchant grievances sub-tab

---

**END OF PHASE 4 PROMPT**
