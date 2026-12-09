# ASSET Ordering Flow — Phase 1A Implementation Prompt
## Data Models + Refund Policy + Grievance Officer + Listing Extensions

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/ASSET-ORDERING-FLOW-PRD.md` — read sections 1, 4.1, 4.2, 4.11, 5 before starting.
> **Source Research:** `/home/z/my-project/ENTERPRISE_ORDERING_FLOW_RESEARCH.md` — read sections 6, 14 before starting.
> **Previous worklog:** Check `worklog.md` for any prior ASSET ordering work.
> **Estimated effort:** 2-3 weeks, ~1,500 LOC, ~40 test assertions.
> **Goal:** Lay the data foundation for the ASSET ordering flow — create new Prisma models, extend existing models with commerce fields, build the refund policy engine, configure grievance officers, and extend the listing UI to surface MRP/discount/HSN/GST/stock/variants/fulfillment modes/refund policy.

---

## MISSION

Today the ASSET storefront shows product listings with only: title, description, category, price, unit, images, tags. There is NO MRP, NO discount display, NO HSN/GST, NO stock indicator, NO variants, NO refund policy, NO country of origin, NO manufacturer info, NO grievance officer display. Consumers cannot make informed purchase decisions.

This phase creates the data foundation: 5 new Prisma models (RefundPolicy, GrievanceOfficer, DeliveryAddress, ConsumerWallet, WalletTransaction — the last two are schema-only, service built in Phase 5), extends 3 existing models (AssetListing +26 fields, AssetStorefront +3 fields, TenantPaymentConfig +4 fields), builds the refund policy engine with per-vertical defaults, configures grievance officers, extends the listing UI with all commerce fields, and surfaces refund policy + grievance officer info on the storefront.

After this phase, a consumer viewing a product on ASSET sees: MRP (strikethrough if discounted), discount %, "You save ₹X", stock indicator, refund policy box ("🔄 7-day return • Full refund • No restocking fee"), country of origin, manufacturer (for electronics/medical), delivery options, and the grievance officer contact in the storefront footer.

---

## CONTEXT — Files to Read FIRST (mandatory)

1. **PRD §4.1** — Product Listing (new AssetListing fields)
2. **PRD §4.2** — Refund Policy Engine (RefundPolicy model, 6 archetypes, default policies per vertical)
3. **PRD §4.11** — Grievance Officer + Compliance (GrievanceOfficer model, display rules)
4. **PRD §5** — Data Model Summary (new + extended + reused models)
5. **PRD Appendix A** — Default Refund Policies per Vertical (17-row matrix)
6. **PRD Appendix B** — GST Place of Supply Rules per Vertical (12-row matrix)
7. **Research §6** — Refund Policy Engine Patterns (Amazon, Flipkart, Swiggy, Zomato, Blinkit, Zepto)
8. **`/home/z/my-project/prisma/schema.prisma`** lines 7837-7960 — existing AssetStorefront, AssetListing, AssetInquiry, AssetConsumer models
9. **`/home/z/my-project/prisma/schema.prisma`** lines 768-810 — existing InventoryItem model (source for HSN/GST/stock sync)
10. **`/home/z/my-project/src/components/dashboard/tabs/asset-tab.tsx`** — existing listing UI (extend the create/edit dialog)
11. **`/home/z/my-project/src/app/asset/[slug]/storefront-page-client.tsx`** — existing storefront UI (extend product detail view)
12. **`/home/z/my-project/src/lib/admin/rbac-service.ts`** — admin RBAC (add "refund_policies" section)
13. **`/home/z/my-project/src/lib/api-helpers.ts`** — getAuthContext (tenant), getAdminAuthContext (admin)

---

## PREREQUISITES

```bash
cd /home/z/my-project
git pull
bun run lint           # must pass with 0 errors
bun run db:push        # ensure schema is in sync
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/  # dev server running
```

---

## STEP 1 — New Prisma Models

Add to `prisma/schema.prisma` (after the existing AssetConsumer model, ~line 7960):

### 1.1 RefundPolicy model

```prisma
model RefundPolicy {
  id                 String   @id @default(cuid())
  tenantId           String
  name               String   // "7-day return", "No refund", "Replacement only"
  archetype          String   // no_refund|replacement_only|return_full|return_partial|store_credit|non_refundable_service
  returnWindowDays   Int      // 0 for no_refund/replacement_only/non_refundable_service
  restockingFeePct   Float    @default(0)
  refundMethod       String   // source|store_credit|wallet
  isReturnable       Boolean  @default(true)
  returnShippingFee  Float    @default(0)
  replacementOnly    Boolean  @default(false)
  applicableCategories String? // JSON array of category names. NULL = all.
  description        String?  // shown to consumer
  isActive           Boolean  @default(true)
  isDefault          Boolean  @default(false) // one default per tenant
  createdAt          DateTime @default(now())
  updatedAt          DateTime @updatedAt

  tenant   Tenant           @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  listings AssetListing[]   // listing-level override

  @@index([tenantId])
  @@index([tenantId, isDefault])
}
```

### 1.2 GrievanceOfficer model

```prisma
model GrievanceOfficer {
  id              String   @id @default(cuid())
  tenantId        String  @unique
  adminUserId     String?  // AdminUser.id (if internal)
  name            String
  email           String
  phone           String
  designation     String  @default("Grievance Officer")
  responseSLAHours Int    @default(48)
  resolutionSLADays Int  @default(30)
  isActive        Boolean @default(true)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  tenant          Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
}
```

### 1.3 DeliveryAddress model

```prisma
model DeliveryAddress {
  id              String   @id @default(cuid())
  consumerId      String
  label           String   // "Home", "Work", "Other"
  name            String
  phone           String
  line1           String
  line2           String?
  city            String
  state           String
  pincode         String
  latitude        Float?
  longitude       Float?
  instructions    String?
  isDefault       Boolean  @default(false)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  consumer        AssetConsumer @relation(fields: [consumerId], references: [id], onDelete: Cascade)

  @@index([consumerId])
}
```

### 1.4 ConsumerWallet model (schema only — service built in Phase 5)

```prisma
model ConsumerWallet {
  id              String   @id @default(cuid())
  consumerId      String  @unique
  balancePaise    Int      @default(0)
  currency        String   @default("INR")
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  consumer        AssetConsumer @relation(fields: [consumerId], references: [id], onDelete: Cascade)
  transactions    WalletTransaction[]
}
```

### 1.5 WalletTransaction model (schema only — service built in Phase 5)

```prisma
model WalletTransaction {
  id              String   @id @default(cuid())
  walletId        String
  type            String   // credit|debit
  amountPaise     Int
  reason          String   // refund|store_credit|topup|purchase|adjustment|expiry
  referenceType   String?  // order_refund|admin_adjustment|topup|purchase
  referenceId     String?
  balanceAfterPaise Int
  notes           String?
  createdAt       DateTime @default(now())

  wallet          ConsumerWallet @relation(fields: [walletId], references: [id], onDelete: Cascade)

  @@index([walletId, createdAt])
}
```

Add reverse relations to `Tenant`:
```prisma
  refundPolicies      RefundPolicy[]
  grievanceOfficers   GrievanceOfficer[]
```

Add reverse relations to `AssetConsumer`:
```prisma
  deliveryAddresses   DeliveryAddress[]
  wallet             ConsumerWallet?
```

Run: `bun run db:push`

---

## STEP 2 — Extend AssetListing Model

Add 26 fields to `AssetListing` (after existing fields, before `@@index` lines):

```prisma
  // ─── Phase 1A: Commerce fields ───────────────────────────────────────
  mrp               Float?   // Maximum Retail Price (printed on product)
  sellingPrice      Float    // The price the customer pays (after listing-level discount)
  discountPct       Float?   // Auto-computed: ((mrp - sellingPrice) / mrp) * 100
  discountAmount    Float?   // Auto-computed: mrp - sellingPrice
  hsnCode           String?  // HSN/SAC for GST. Inherited from InventoryItem if sourceType = inventory_item
  gstRate           Float?   // GST % (0/5/12/18/28)
  isInclusiveGst    Boolean  @default(true) // true = MRP includes GST (kirana default)
  quantityInStock   Float?   // Live stock. NULL = unlimited. Auto-synced from InventoryItem.
  unitOfMeasure     String?  // piece|kg|litre|dozen|carton|box
  minOrderQty       Float    @default(1)
  maxOrderQty       Float?   // NULL = no cap
  variantsJson      String?  // JSON: [{name, value, priceDelta, sku, stock}]
  refundPolicyId    String?  // FK to RefundPolicy. NULL = tenant default
  fulfillmentModesJson String? // JSON: ["porter_delivery", "click_collect", "self_delivery"]
  deliveryRadiusKm Int?     // NULL = national
  preparationTimeMin Int?    // Time to pack before rider pickup
  countryOfOrigin   String?  // Default "India". Mandatory per Consumer Protection Rules 2020
  manufacturerName  String?  // For electronics/medical
  manufacturerAddress String? // For electronics/medical
  warrantyMonths    Int?     // For electronics
  isReturnable      Boolean  // Computed from RefundPolicy
  returnWindowDays Int?     // Computed from RefundPolicy
  restockingFeePct  Float?   // Computed from RefundPolicy
  ingredientsJson   String?  // For food/medical
  nutritionalInfoJson String? // For food
  storageInstructions String? // For perishables
  batchNumber       String?  // For medical
  expiryDate        DateTime? // For medical/perishables

  refundPolicy     RefundPolicy? @relation(fields: [refundPolicyId], references: [id], onDelete: SetNull)
```

Run: `bun run db:push`

**Backward compatibility:** `sellingPrice` defaults to the existing `price` field value via a migration script (Step 11). The `price` field is kept for backward compat — `sellingPrice` is the canonical price going forward.

---

## STEP 3 — Extend AssetStorefront Model

Add 3 fields:
```prisma
  latitude          Float?   // for Porter pickup
  longitude         Float?   // for Porter pickup
  grievanceOfficerId String? // FK to GrievanceOfficer (denormalized for quick access)
```

Run: `bun run db:push`

---

## STEP 4 — Extend TenantPaymentConfig Model

Add 4 fields (after existing fields):
```prisma
  // ─── Phase 1A: Marketplace payment extensions ───────────────────────
  webhookSecretEncrypted String? // AES-256-GCM encrypted — for Razorpay webhook signature verification
  settlementBankAccount  String? // merchant bank account number (for v1 payouts)
  settlementIfsc        String? // merchant bank IFSC code
  routeLinked           Boolean @default(false) // for v2 Razorpay Route split settlement
```

Run: `bun run db:push`

---

## STEP 5 — Refund Policy Service

**New file:** `src/lib/refund-policy-service.ts`

### Functions (implement all):

```typescript
// Create a custom refund policy for a tenant
export async function createRefundPolicy(tenantId: string, data: {
  name: string
  archetype: "no_refund" | "replacement_only" | "return_full" | "return_partial" | "store_credit" | "non_refundable_service"
  returnWindowDays: number
  restockingFeePct?: number
  refundMethod: "source" | "store_credit" | "wallet"
  isReturnable?: boolean
  returnShippingFee?: number
  replacementOnly?: boolean
  applicableCategories?: string[]
  description?: string
}): Promise<RefundPolicy>

// List all policies for a tenant (active + inactive)
export async function listRefundPolicies(tenantId: string, filters?: { isActive?: boolean }): Promise<RefundPolicy[]>

// Get one policy
export async function getRefundPolicy(tenantId: string, policyId: string): Promise<RefundPolicy | null>

// Update a policy (cannot change archetype if any order uses a snapshot — but snapshots are Phase 1B)
export async function updateRefundPolicy(tenantId: string, policyId: string, patch: Partial<RefundPolicy>): Promise<RefundPolicy>

// Soft delete (set isActive=false). Hard delete only if no listings use it.
export async function deleteRefundPolicy(tenantId: string, policyId: string): Promise<void>

// Set as tenant default (unset previous default)
export async function setDefaultRefundPolicy(tenantId: string, policyId: string): Promise<void>

// Auto-seed default policies per vertical on tenant signup
// Per PRD Appendix A: 17 policy subtypes across 10 verticals
export async function seedDefaultPoliciesForTenant(tenantId: string, businessType: string): Promise<void>

// Resolve the effective policy for a listing: listing override → tenant default → vertical default
export async function getEffectivePolicyForListing(listingId: string): Promise<RefundPolicy | null>

// Compute isReturnable, returnWindowDays, restockingFeePct from the effective policy
export async function computeListingRefundFields(listingId: string): Promise<{
  isReturnable: boolean
  returnWindowDays: number
  restockingFeePct: number
  refundMethod: string
  policyName: string
  policyDescription: string | null
}>

// Get a snapshot of the policy at a point in time (for order placement — Phase 1B)
export async function snapshotPolicy(policyId: string): Promise<{
  policyId: string
  archetype: string
  returnWindowDays: number
  restockingFeePct: number
  refundMethod: string
  description: string | null
}>
```

### Default policies per vertical (seedDefaultPoliciesForTenant):

Use PRD Appendix A. For each vertical, create the appropriate policies:

| Vertical | Policy name | Archetype | Window | Restocking | Refund method |
|---|---|---|---|---|---|
| kirana (perishable) | "No refund (perishable)" | no_refund | 0 | 0% | source |
| kirana (non-perishable) | "7-day return" | return_full | 7 | 0% | source |
| restaurant | "No refund (food)" | no_refund | 0 | 0% | source |
| restaurant (cancel before) | "Cancel before acceptance" | return_full | 0 | 0% | source |
| pharmacy (Rx) | "No refund (Schedule H/H1)" | no_refund | 0 | 0% | source |
| pharmacy (OTC) | "Replacement only (unopened)" | replacement_only | 7 | 0% | source |
| salon (service) | "Non-refundable service" | non_refundable_service | 0 | 0% | source |
| salon (service, cancel 24h+) | "Cancel 24h before" | return_full | 0 | 0% | source |
| salon (product) | "7-day return (unopened)" | return_full | 7 | 0% | source |
| electronics | "10-day replacement/return" | replacement_only | 10 | 5% | source |
| real_estate | "Non-refundable (token)" | non_refundable_service | 0 | 0% | source |
| auto | "Non-refundable (parts installed)" | non_refundable_service | 0 | 0% | source |
| auto (parts not installed) | "7-day return" | return_full | 7 | 0% | source |
| travel | "Per airline policy" | non_refundable_service | 0 | 0% | source |
| coaching (course) | "7-day return (course)" | return_full | 7 | 0% | source |
| coaching (material) | "7-day return (unopened)" | return_full | 7 | 0% | source |
| agency | "Non-refundable (custom work)" | non_refundable_service | 0 | 0% | source |

The first policy for each vertical is set as `isDefault = true`.

---

## STEP 6 — Refund Policy API Routes

### Admin routes (super_admin + admin read, super_admin write)

**New files under `src/app/api/v1/admin/refund-policies/`:**

- `route.ts` — `GET` (list, read access) + `POST` (create, write access)
- `[id]/route.ts` — `GET` (detail) + `PATCH` (update, write) + `DELETE` (soft delete, write)
- `[id]/set-default/route.ts` — `POST` (set as default, write)

### Tenant routes (owner/admin)

**New files under `src/app/api/v1/refund-policies/`:**

- `route.ts` — `GET` (list) + `POST` (create)
- `[id]/route.ts` — `GET` + `PATCH` + `DELETE`
- `[id]/set-default/route.ts` — `POST`

### Public route (no auth — for ASSET storefront display)

- `src/app/api/v1/refund-policies/listing/[listingId]/route.ts` — `GET` — returns the effective policy for a listing (for ASSET app display)

---

## STEP 7 — Grievance Officer Service

**New file:** `src/lib/grievance-officer-service.ts`

```typescript
// Upsert grievance officer (one per tenant)
export async function setGrievanceOfficer(tenantId: string, data: {
  name: string
  email: string
  phone: string
  designation?: string
  responseSLAHours?: number
  resolutionSLADays?: number
}): Promise<GrievanceOfficer>

// Get tenant's grievance officer
export async function getGrievanceOfficer(tenantId: string): Promise<GrievanceOfficer | null>

// Return formatted string for storefront footer
export async function displayOnStorefront(tenantId: string): Promise<string | null>
// Returns: "Grievance Officer: Suresh Patel — suresh@sharma-kirana.in — +91 98765 43210"
// Returns null if no officer configured
```

---

## STEP 8 — Grievance Officer API Routes

**Tenant routes:**
- `src/app/api/v1/grievance-officer/route.ts` — `GET` (get) + `POST` (upsert)

**Public route (no auth — for storefront footer):**
- `src/app/api/v1/grievance-officer/[slug]/route.ts` — `GET` — returns officer info by storefront slug

---

## STEP 9 — Add "refund_policies" to Admin RBAC

**Update:** `src/lib/admin/rbac-service.ts`

- Add `"refund_policies"` to `SECTIONS` array
- Add to `RBAC_MATRIX`:
  - `super_admin: write`
  - `admin: read`
  - `support_agent: none`
  - `billing_agent: none`
  - `onboarding_specialist: none`
  - `compliance_officer: read`
  - `engineering: write`

---

## STEP 10 — Extend Listing UI (asset-tab.tsx)

**Update:** `src/components/dashboard/tabs/asset-tab.tsx`

Extend the listing create/edit dialog with new fields:

1. **Pricing section:**
   - MRP field (number input)
   - Selling price (number input, defaults to existing `price` field)
   - Auto-computed discount % display (read-only): "10% off MRP"
   - Auto-computed "You save" display: "₹5 off"

2. **Tax section:**
   - HSN code (text input, auto-filled from linked InventoryItem if `sourceType = inventory_item`)
   - GST rate dropdown (0% / 5% / 12% / 18% / 28%)
   - Inclusive GST toggle (default: true for kirana, false for B2B)

3. **Inventory section:**
   - Quantity in stock (number, auto-synced from InventoryItem if linked, editable if manual listing)
   - Unit of measure dropdown (piece/kg/litre/dozen/carton/box)
   - Min order qty (default 1)
   - Max order qty (optional)

4. **Variants section (collapsible):**
   - Add/remove variant rows: name (e.g. "Color"), value (e.g. "Blue"), price delta (+₹50), SKU, stock
   - Stored as variantsJson

5. **Refund policy section:**
   - Dropdown: select from tenant's active policies, or "Use tenant default"
   - Show selected policy summary: "7-day return, full refund, no restocking fee"

6. **Fulfillment section:**
   - Checkboxes: ☑ Porter delivery, ☑ Click & Collect, ☐ Self delivery
   - Delivery radius (km) — only if Porter delivery checked
   - Preparation time (min) — default per vertical (kirana: 5, restaurant: 20, electronics: 60)

7. **Compliance section (collapsible):**
   - Country of origin (default "India")
   - Manufacturer name (for electronics/medical)
   - Manufacturer address (for electronics/medical)
   - Warranty months (for electronics)

8. **Product info section (collapsible, per vertical):**
   - Ingredients (for food/medical) — textarea
   - Nutritional info (for food) — JSON editor or textarea
   - Storage instructions (for perishables) — textarea
   - Batch number (for medical) — text
   - Expiry date (for medical/perishables) — date picker

---

## STEP 11 — Extend Storefront UI (storefront-page-client.tsx)

**Update:** `src/app/asset/[slug]/storefront-page-client.tsx`

### 11.1 Product detail view — add sections (in order, after existing title/price):

1. **Price block** (replace existing simple price):
   - `sellingPrice` (bold, large)
   - `mrp` (strikethrough, smaller, only if different from sellingPrice)
   - Discount % badge (red): "10% OFF"
   - "You save ₹X" text

2. **Stock + delivery indicator:**
   - "In stock: 50kg" (green) or "Out of stock" (red) or "Available" (if quantityInStock is null)
   - "Delivery in 30 min to 411001" (auto-detected from consumer pincode — if available, else generic)

3. **Refund policy box** (green/amber/red border based on archetype):
   - "🔄 7-day return • Full refund • No restocking fee"
   - Or: "🚫 No refund" (red, for perishables/Rx)
   - Or: "🔄 Replace only" (amber, for electronics)
   - "View full policy" link → opens modal with full description

4. **Compliance info** (collapsible "Product details"):
   - Country of origin: India
   - Manufacturer: Samsung India Electronics Pvt Ltd
   - Manufacturer address: Noida, UP
   - Warranty: 12 months
   - HSN: 1101
   - GST: 5% (inclusive)

5. **Product info** (collapsible, per vertical):
   - Ingredients (if food/medical)
   - Nutrition facts (if food)
   - Storage instructions (if perishable)
   - Batch: BATCH12345 (if medical)
   - Expiry: 31 Dec 2026 (if medical/perishable)

### 11.2 Storefront footer — add grievance officer info:

```tsx
<div className="border-t pt-4 mt-8 text-xs text-muted-foreground">
  <p className="font-medium">Grievance Officer</p>
  <p>{officer.name} — {officer.email} — {officer.phone}</p>
  <p className="mt-1">For complaints: {officer.responseSLAHours}h acknowledgement, {officer.resolutionSLADays}d resolution</p>
</div>
```

Fetch officer via `GET /api/v1/grievance-officer/[slug]` (public, no auth).

---

## STEP 12 — Migration Script

**New file:** `prisma/seed-refund-policies.ts`

```typescript
// For each existing tenant:
// 1. Seed default refund policies per their businessType (per PRD Appendix A)
// 2. Set the first policy as isDefault = true
// 3. For each existing AssetListing, set refundPolicyId to the tenant's default policy
// 4. Set sellingPrice = price (backward compat)
// 5. Compute discountPct and discountAmount if mrp is set
// Idempotent — running twice doesn't duplicate (check if policies already exist)
```

**Add to `package.json`:**
```json
"db:seed:refund-policies": "bun prisma/seed-refund-policies.ts"
```

**Run:** `bun run db:seed:refund-policies`

---

## STEP 13 — Hook Refund Policy Seeding into Signup

**Update:** `src/app/api/v1/auth/signup/route.ts`

After tenant creation, call:
```typescript
await seedDefaultPoliciesForTenant(tenant.id, tenant.businessType)
```

This ensures every new tenant gets the right default policies for their vertical.

---

## STEP 14 — Admin Refund Policies UI

**New file:** `src/app/admin/refund-policies/page.tsx`

- Dashboard cards: total policies, active policies, default policy
- Policies table: name, archetype, window, restocking fee, refund method, is default, is active, actions
- Create/Edit dialog with all fields
- "Set as default" button per policy
- Filter by archetype, active status

**Add to admin sidebar:** `src/app/admin/layout.tsx`
```typescript
{ label: "Refund Policies", href: "/admin/refund-policies", icon: Shield, section: "refund_policies" }
```

---

## STEP 15 — Tests

**New file:** `tests/refund-policy.test.ts` (~30 assertions)

1. `createRefundPolicy` — happy path + validation (archetype must be valid, returnWindowDays >= 0)
2. `listRefundPolicies` — filters by isActive
3. `getRefundPolicy` — found + not found
4. `updateRefundPolicy` — update fields
5. `deleteRefundPolicy` — soft delete (isActive=false)
6. `setDefaultRefundPolicy` — one default per tenant (unset previous)
7. `seedDefaultPoliciesForTenant` — per-vertical defaults (test all 10 verticals)
8. `getEffectivePolicyForListing` — listing override → tenant default → vertical default
9. `computeListingRefundFields` — computed fields (isReturnable, returnWindowDays, restockingFeePct)
10. `snapshotPolicy` — returns immutable snapshot
11. Idempotent seeding — running twice doesn't duplicate
12. Cannot delete policy used by listings (return error, suggest deactivation instead)

**New file:** `tests/grievance-officer.test.ts` (~10 assertions)

1. `setGrievanceOfficer` — upsert (one per tenant)
2. `getGrievanceOfficer` — returns config + null if not set
3. `displayOnStorefront` — formatted string
4. SLA defaults (48h ack, 30d resolve)
5. Update officer (change name/email/phone)

---

## STEP 16 — Acceptance

```bash
cd /home/z/my-project
bun run db:push                              # Schema with new + extended models
bun run db:seed:refund-policies               # Migrate existing tenants
bun run lint                                  # 0 errors
bun tests/refund-policy.test.ts              # 30 assertions pass
bun tests/grievance-officer.test.ts          # 10 assertions pass
bun run dev &                                # Dev server compiles
# Agent Browser: /admin/refund-policies → list + create + edit + set default
# Agent Browser: /asset/[slug] → listing detail shows MRP, discount, refund policy box, grievance officer in footer
# Agent Browser: dashboard → asset tab → edit listing → new fields (MRP, HSN, GST, variants, refund policy, fulfillment modes)
# All 22 existing admin tests still pass (no regression)
```

---

## CRITICAL — DO NOT

- DO NOT create the `MarketplaceOrder` model yet (that's Phase 1B)
- DO NOT build the cart or checkout flow yet (that's Phase 1B)
- DO NOT modify the existing `AssetInquiry` flow (it stays for non-order inquiries)
- DO NOT break the existing `asset-tab.tsx` listing UI (only extend the dialog — keep all existing fields working)
- DO NOT remove the `price` field on `AssetListing` (keep for backward compat; `sellingPrice` defaults to `price`)
- DO NOT store plaintext Razorpay keys (use existing `TenantPaymentConfig` encryption via `integrations/credential-vault.ts`)
- DO NOT skip the migration script (existing tenants need default policies + sellingPrice = price)
- DO NOT use `bun run build`
- DO NOT modify the `AssetPromotion` model (that's for paid promotions, separate from refund policies)
- DO NOT create the `Grievance` model yet (that's Phase 4 — this phase only creates `GrievanceOfficer` config)

---

## NEXT PHASE HANDOFF

Phase 1B will build the cart + checkout + Razorpay payment flow. It depends on:
- `RefundPolicy` model (for cart item snapshots at checkout time)
- Extended `AssetListing` (for cart item pricing + stock + variants + refund policy)
- Extended `TenantPaymentConfig` (for Razorpay config + webhook secret)
- `GrievanceOfficer` (for checkout confirmation display)
- `DeliveryAddress` model (for checkout address selection)
- `ConsumerWallet` + `WalletTransaction` (schema only — service built in Phase 5)

The next agent (Phase 1B implementer) should read this phase's worklog entry to understand what was built. The key artifacts:
- `src/lib/refund-policy-service.ts` — refund policy CRUD + effective policy resolution
- `src/lib/grievance-officer-service.ts` — grievance officer config
- Extended `AssetListing` with 26 commerce fields
- Extended `AssetStorefront` with lat/lng + grievanceOfficerId
- Extended `TenantPaymentConfig` with webhook secret + settlement bank details
- Migration script seeded all existing tenants with per-vertical default policies

---

**END OF PHASE 1A PROMPT**
