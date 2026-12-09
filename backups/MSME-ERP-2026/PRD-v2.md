# MSME-ERP-PRD-2026 (v2 — Catalog + Service Provider aware)

> **Product Requirements Document for the MindStack AI MSME vertical.**
> **Status:** Draft v2 — supersedes the v1 master prompt's implicit assumptions.
> **Scope:** Add a complete MSME (Micro/Small/Medium Enterprise) ERP to MindStack AI's existing `businessType="msme"` slot. Reuse the kirana stack (UniversalInvoice, InventoryItem, StockMovement, Supplier, Bill, BankAccount, JournalEntry, ChartOfAccounts, FinancialPeriod) + kirana lib files (kirana-gst, kirana-accounting, kirana-bank, kirana-supplier, kirana-bills, kirana-reports, kirana-purchase-orders, kirana-purchase-returns, kirana-customer-ledger, kirana-festivals, kirana-demand-forecast, kirana-bill-vision, kirana-audit-log, kirana-voice-input, kirana-invoice, gst-config, kirana-gst-report, kirana-image-preprocessor, ocr-service). All NEW models are prefixed `Msme*` (e.g. `MsmeProductCategory`, `MsmeService`, `MsmeBom`, `MsmeWorkOrder`, `MsmeJobWorkOrder`, `MsmeServiceRequest`, `MsmeUdyamProfile`, `MsmeTdsChallan`, `MsmePayrollRun`, `MsmeMudraApplication`, `MsmeCashFlowForecast`, etc.). All NEW lib files under `src/lib/msme-erp/`. All NEW API routes under `src/app/api/v1/msme/`. All NEW dashboard tabs under `src/app/(dashboard)/[tenant]/msme/`.
> **Estimated total LOC:** ~16,000 across 3 phases (Phase 1: ~5,000; Phase 2: ~5,500; Phase 3: ~5,500).
> **Estimated effort:** 14-20 weeks (3 sequential phases).

---

## 1. Vision + Problem Statement

India has **7.61 crore (76.1 million) MSMEs** registered on the Udyam Portal (Sansad.in PIB, July 2025), contributing **~30% to GDP, 35.4% to manufacturing output, 48.58% to exports, 19.5 crore declared employment** (Economic Survey 2025-26). 99.3% are Micro. Top 5 states by MSME count: Maharashtra (3.71M) > Tamil Nadu (2.17M) > UP (2.03M) > Karnataka > Gujarat.

**The problem**: 95% of these MSMEs still use **pen + paper or Excel** for accounting, inventory, payroll, and compliance. Of those that use software, ~85% use Tally Prime (₹21-54K perpetual) which is desktop-first + accounting-only, with no AI / WhatsApp / multi-channel capabilities. **Zoho Books** (₹999-4999/yr) is cloud + GST-e-invoice-e-way but is accounting-first, not vertical-aware. **Vyapar** (₹2-5K/yr) is GST billing + mobile but shallow. **Marg ERP** (₹8,991-12,500) has vertical add-ons but is desktop.

**No competitor offers**: AI cash-flow forecasting + WhatsApp-based accounting + AI vendor negotiation + ABDM/ABHA-compatible patient records (for clinic MSMEs) + Government scheme eligibility checker + ASSET mobile app for product/service catalog listing + multi-channel customer booking.

**MindStack AI's MSME vertical will**:
1. Reuse the kirana stack (UniversalInvoice, InventoryItem, etc.) — no duplication.
2. Add a **product + service catalog** with categories, variants, multi-image, price lists, units of measure — so manufacturers can list SKUs and service providers can list service offerings.
3. Add a **3-way activity-type-aware dashboard** (Manufacturer / Trader / Service Provider) with each activity type showing different default tabs.
4. Add **Udyam profile + GST compliance + TDS + payroll + banking + MSME Samadhaan** auto-filing.
5. Add **manufacturing workflows** (BOM, work orders, shop floor, job work / sub-contract).
6. Add **service-provider workflows** (service requests, timesheets, project-based billing, service delivery + SLA tracking).
7. Add **AI features** (cash-flow forecast, smart payment reminders, invoice OCR, WhatsApp accounting, vendor negotiation, festival demand forecast).
8. Add **government scheme eligibility + applications** (MUDRA, PMEGP, CLCSS, CGTMSE, Stand-Up India, TUFS, ASPIRE).
9. Add **e-commerce catalog listing** for ASSET app (B2B + B2C product catalog + service catalog visible to consumers + businesses).
10. Add **multi-channel customer engagement** — WhatsApp/Instagram/Website/ASSET chatbot integration for order taking, service booking, payment reminders.

---

## 2. Target Users — Three Personas

### Persona 1: **Manufacturer Manoj** (Pune auto-ancillary small manufacturer)
- **Sub-type**: `manufacturing` (sub-type: `auto_ancillary` / `engineering` / `food_processing` / `textile` / `chemical` / `pharma` / `electrical` / `plastic` / `fmcg` / `handicraft`)
- **Investment**: ₹3cr in plant + machinery
- **Turnover**: ₹15cr/year
- **Classification**: Small (≤ ₹10cr investment, ≤ ₹50cr turnover)
- **Employees**: 35 (5 staff in office + 30 shop-floor operators)
- **Top pains**:
  - BOM management — each product has 20-50 components; revisions every quarter; cost variance hard to track.
  - Work orders — paper-based, no real-time shop-floor visibility; cannot see which operation is on which work order.
  - Job work — sends out raw material to sub-contractors (heat-treatment, plating, painting); tracks 57F4 challans; tracks material returns + wastage.
  - PF/ESI/TDS/PT payroll — 35 employees, runs monthly; manually files ECR (PF) + PSE (ESI) + 24Q (salary TDS).
  - GST e-invoice (mandatory because turnover ≥ ₹5cr) + e-way bill for every consignment ≥ ₹50K.
  - Debtor aging — top 5 customers owe ₹2.3cr; cannot see who is late by how much; spends Sundays calling them.
  - MSME Samadhaan — buyers delay payments beyond 45 days; needs to file Form MSME-1 + Form 457.
- **Dream**: "Tell me what to manufacture next based on what's selling. Remind my debtors automatically. File my PF/ESI/TDS automatically. Show me my cash-flow forecast for next 90 days."

### Persona 2: **Trader Tara** (Surat textile trading, wholesale + retail)
- **Sub-type**: `trading` (sub-type: `wholesale` / `retail` / `distributor` / `e_commerce` / `b2b_reseller`)
- **Investment**: ₹50L (mostly inventory)
- **Turnover**: ₹4cr/year
- **Classification**: Micro (≤ ₹1cr investment, ≤ ₹5cr turnover)
- **Employees**: 4 (1 accountant + 1 sales + 2 godown staff)
- **Top pains**:
  - Inventory across 3 godowns (Surat main + Mumbai branch + Bhiwandi warehouse); cannot see consolidated stock in real time.
  - Product catalog — 1,200 SKUs across 50 categories (sarees, dress materials, kurtis, lehengas, suits, fabrics). Needs sub-categories (Banarasi silk, Kanjivaram, Chiffon, Georgette) + variants (color + size) + multiple images per product.
  - Customer-segment-based pricing — wholesale price, retail price, distributor price, festival discount price; same SKU 4 different prices.
  - GST billing — B2B + B2C; e-invoice for B2B ≥ ₹5cr (not yet mandatory for her, but starting next FY); e-way bill for inter-state.
  - Customer khaata (credit accounts) — 80 customers on credit; needs aging + dunning letters.
  - Festival season demand forecast — Diwali + wedding season (Oct-Jan) drives 60% of annual sales; cannot predict which SKUs to stock up.
- **Dream**: "Show me my top 50 SKUs by sale velocity per season. Suggest what to reorder. Send my slow-moving stock for clearance discount via WhatsApp broadcast. Let my customers browse my catalog on ASSET app + place orders directly."

### Persona 3: **Service-provider Sunita** (Bangalore IT services + training)
- **Sub-type**: `services` (sub-type: `it_services` / `consultancy` / `training` / `repair` / `beauty_salon` / `catering` / `interior_design` / `event_management` / `logistics` / `professional_services`)
- **Investment**: ₹20L (laptops + office equipment)
- **Turnover**: ₹1.2cr/year
- **Classification**: Micro
- **Employees**: 8 (3 developers + 2 trainers + 2 sales + 1 HR)
- **Top pains**:
  - **Service catalog** — sells 6 services: Web Development (₹40K-2L per project), Mobile App Development (₹1L-5L), AWS Migration (₹50K-2L), Corporate Python Training (₹2K per participant per day), Data Analytics Consulting (₹1.5K per hour), DevOps Setup (₹30K-1L). Each has different pricing model (fixed/hourly/per-day/per-project).
  - **Timesheets** — 3 developers + 2 trainers log hours per project per day; manual Excel; cannot see if a project is over-budget until it's too late.
  - **Project-based billing** — milestones (50% advance, 25% mid, 25% delivery); tracks milestone completion; auto-generates next milestone invoice.
  - **Service request** — customer raises "ticket" (training request, support ticket, dev bug fix); needs SLA tracking + assignment to employee + resolution + customer feedback.
  - **GST** — services are SAC-coded (9983 IT services 18%, 9987 training 18% with conditional exemption for vocational training, 9985 consulting 18%); e-invoice for B2B ≥ ₹5cr.
  - **Payroll** — 8 employees, professional tax per Karnataka slabs (₹200/mo), TDS u/s 192.
  - **No inventory** — she doesn't need InventoryItem. But she DOES need a Service catalog with hourly rates.
- **Dream**: "My customers can book training slots via ASSET app. My developers log time via WhatsApp ('I spent 4 hours on Project Alpha today'). I get a warning when a project is 80% consumed. Auto-generate the next milestone invoice + email it to the customer."

---

## 3. Activity Type + Sub-type Taxonomy

The MSME vertical is split by `MsmeActivityProfile.activityType`:

| activityType | sub-types | Default dashboard tabs |
|---|---|---|
| `manufacturing` | `auto_ancillary` `engineering` `food_processing` `textile` `chemical` `pharma` `electrical` `plastic` `fmcg` `handicraft` `furniture` `leather` `paper` `glass` `metal_working` `printing` | Dashboard, Products + BOM, Work Orders, Shop Floor, Job Work, Inventory, GST, Banking, Payroll, Reports, AI Insights, ASSET Catalog |
| `trading` | `wholesale` `retail` `distributor` `e_commerce` `b2b_reseller` `kirana` `agri_trading` | Dashboard, Catalog, Inventory, Customers (khaata), Suppliers, GST, Banking, Reports, AI Insights, ASSET Catalog |
| `services` | `it_services` `consultancy` `training` `repair` `beauty_salon` `catering` `interior_design` `event_management` `logistics` `professional_services` `accounting` `legal` `marketing` `fitness` `tutoring` | Dashboard, Service Catalog, Service Requests, Projects, Timesheets, Customers, GST, Banking, Payroll, Reports, AI Insights, ASSET Catalog |

A MSME can have **multiple activity types** (e.g. a textile MSME that manufactures + wholesales — set both `manufacturing` + `trading`). The dashboard shows the union of tabs.

---

## 4. Catalog Model — Product + Service

The Catalog is the **foundation** for all 3 personas. Without it, MSMEs cannot list what they sell.

### 4.1 Product Category Tree (MsmeProductCategory)

- Hierarchical — `parentId` self-reference (null = root)
- Up to 4 levels deep (e.g. `Textile > Saree > Banarasi > Silk`)
- Per-category HSN default (so a new product in the category inherits the HSN, but can override)
- Per-category GST rate default (override-able per product)
- Per-category image (banner)
- Active / inactive flag (deactivate hides all subcategories + products)
- Slug for ASSET app URL (e.g. `/asset/storefront/acme-textiles/category/banarasi-sarees`)
- Sort order for custom ordering in the UI

### 4.2 Product (MsmeProduct)

- Linked to `InventoryItem` (the SKU-level stock record) via `inventoryItemId` (optional — a service product has no inventory)
- Linked to `MsmeProductCategory` (required)
- Name + description (English + Hindi + regional language options)
- Brand + manufacturer + model + SKU code
- Multiple images (MsmeProductImage — 1-to-N, sort order, alt text, isPrimary)
- Multiple variants (MsmeProductVariant — 1-to-N, color/size/style/grade, each variant is its own InventoryItem)
- HSN code (inherits from category, override-able)
- GST rate (inherits from category, override-able)
- Unit of measure (piece / kg / litre / dozen / carton / box / pack / metre / square-metre / hour / day / session / project)
- Sale price (MRP) + cost price + wholesale price + distributor price + special B2B price
- Reorder level + reorder quantity (auto-PO suggestion)
- Tags (JSON array for fast filtering — `["silk", "handwoven", "wedding"]`)
- Attributes (JSON — flexible key-value: `{ material: "silk", width: "5.5m", weight: "650g" }`)
- SEO fields (metaTitle, metaDescription, slug) for ASSET catalog SEO
- Is returnable (Boolean) + return window days
- Warranty months (for electronics / machinery)
- Perishable (Boolean) + shelf life days (for food)
- Active / inactive flag
- Searchable (for ASSET app — searchable products appear in consumer-facing catalog)
- Bundled products (MsmeProductBundle — a product can be a bundle of N other products at a discount)

### 4.3 Product Variant (MsmeProductVariant)

- Linked to `MsmeProduct` (parent)
- Variant attributes (color, size, style, grade, capacity, length, weight)
- Each variant is its own `InventoryItem` (for stock tracking per variant)
- Variant-level price override (or inherit from parent product)
- Variant-level SKU code + barcode
- Variant-level image (optional — falls back to parent product images)

### 4.4 Product Image (MsmeProductImage)

- Linked to `MsmeProduct`
- Image URL (S3 / cloud storage)
- Alt text (for accessibility + SEO)
- Sort order (1, 2, 3, ...)
- Is primary (one per product)
- Width + height (for responsive UI rendering)

### 4.5 Service Catalog (MsmeService)

For service MSMEs. NOT linked to InventoryItem (services are not stock).

- Linked to `MsmeProductCategory` (services can be categorized too — e.g. IT Services > Web Development)
- Name + description (English + Hindi + regional)
- SAC code (Service Accounting Code — 9983 IT, 9985 consulting, 9987 healthcare, 9984 telecom, 9986 business support, 9982 real estate, 9988 education)
- GST rate (services GST — mostly 18% but 0% for education, healthcare, public transport)
- Pricing model: `fixed` / `hourly` / `per_day` / `per_session` / `per_project` / `retainer_monthly`
- Default price (interpreted per pricing model)
- Default duration (in minutes — for booking slots, if applicable)
- Service-level agreement (SLA response time, SLA resolution time)
- Is bookable (Boolean — if true, customers can book a slot via ASSET app or WhatsApp)
- Is active / inactive
- Tags + attributes (similar to products)
- Multiple images

### 4.6 Price List (MsmePriceList)

Customer-segment-based pricing. A trader has 4 prices for the same SKU:
- Retail (default MRP)
- Wholesale (5% below MRP)
- Distributor (12% below MRP)
- Festival special (flat 15% off)

Each price list:
- Linked to `MsmeProduct` or `MsmeService`
- Price list name (e.g. "Wholesale", "Distributor North Zone")
- Customer segment (e.g. `wholesale`, `distributor`, `b2b_reseller`, `govt_institution`, `walker_in`)
- Effective from / until (date range)
- Discount type: `percentage` / `flat_amount` / `override_price`
- Discount value
- Min order quantity (e.g. wholesale price valid only for qty ≥ 10)

### 4.7 Catalog Search + Filter

- Full-text search on name + description + tags + SKU + brand
- Filter by category tree (multi-select)
- Filter by price range
- Filter by attributes (color = red, size = L)
- Filter by tags (multi-select AND)
- Sort by relevance, price asc/desc, newest, best-selling
- Pagination (default 24 per page, max 100)
- Indexed via Prisma `@@fulltext` (or LIKE in dev SQLite)

---

## 5. Manufacturing Workflow (Persona: Manufacturer Manoj)

### 5.1 Bill of Material (BOM)

A BOM defines what goes into making 1 unit of a finished product.

- BOM code (BOM-001 sequential)
- Linked to `MsmeProduct` (finished good)
- Components (JSON array of `{itemId, qty, unitCost, totalCost}` — each component is an `InventoryItem`)
- Labour cost + overhead cost (per unit of finished good)
- Standard cost = sum(components.totalCost) + labour + overhead
- Revision (auto-increment on component / cost change — keep audit trail)
- Multiple BOMs per product (e.g. BOM-001 for standard version, BOM-002 for premium version)
- Active / inactive

### 5.2 Work Order

A work order is a batch of finished goods to be produced.

- Work order number (WO-00001 sequential)
- Linked to `MsmeBom`
- Planned qty + completed qty + rejected qty
- Status: `open` → `in_progress` → `completed` / `cancelled`
- Start date + due date
- Branch / godown (where the production happens)
- Notes
- Auto-close when completedQty ≥ plannedQty

### 5.3 Shop Floor Entry

Each work order has multiple shop-floor entries (one per operation per shift).

- Operation name (cut / weld / assemble / paint / inspect / pack / ship)
- Qty in / qty out / qty wastage
- Operator (linked to Contact — the employee who did the operation)
- Shift start + end + duration minutes
- Notes
- Auto-update work order completedQty + rejectedQty
- Cost variance = (standard cost per unit) × plannedQty − (actual material cost + actual labour hours × hourly rate)

### 5.4 Job Work / Sub-contract (MsmeJobWorkOrder)

When Manoj sends out raw material to a sub-contractor for a specific operation (e.g. heat-treatment, plating):

- Job work order number (JWO-00001 sequential)
- Job worker (Supplier) — name + Udyam number
- Material issued (JSON array — item, qty, unit, valuation)
- Material issued date
- Material received (JSON array — item, qty, condition)
- Material received date
- Wastage allowed (%) vs actual wastage
- Job charges (sub-contractor's fee) + GST on job charges (18% if job worker has GST)
- Form type (Form 5 / Form IV for CETSS)
- 57F4 challan (required for sub-contract goods movement)
- Status: `material_issued` → `material_received` → `completed` / `cancelled` / `disputed`

### 5.5 Job Work Return (MsmeJobWorkReturn)

When material is returned (with wastage or damage):

- Linked to `MsmeJobWorkOrder`
- Material returned (JSON — item, qty, condition)
- Deduction amount (for wastage beyond allowed)
- Return date
- Status: `received` / `rejected` / `adjusted`

---

## 6. Service Provider Workflow (Persona: Service-provider Sunita)

### 6.1 Service Request (MsmeServiceRequest)

A customer raises a request for a service.

- Service request number (SR-00001 sequential)
- Linked to `MsmeService` (the service being requested)
- Customer (Contact) — could be a new walk-in or existing
- Title + description
- Priority (`low` / `medium` / `high` / `urgent`)
- Status: `open` → `assigned` → `in_progress` → `on_hold` → `resolved` → `closed` / `cancelled` / `reopened`
- Assigned to (Contact — the employee handling the request)
- SLA response due + SLA resolution due (computed from `MsmeService.slaResponseTimeMins` + `slaResolutionTimeMins`)
- SLA breached (Boolean — auto-computed)
- Customer feedback (rating 1-5 + text — captured after resolution)
- Booking channel (`whatsapp` / `instagram` / `website` / `asset` / `manual`)
- Booking channel ID (ConnectedChannel)
- Linked project (optional — if part of a larger project)
- Linked timesheets (1-to-N — each time the assigned employee logs hours, it's a Timesheet row linked back to this SR)

### 6.2 Timesheet (MsmeTimesheet)

Each employee logs time against a service request or project.

- Linked to `MsmeServiceRequest` (optional — could be standalone "internal work")
- Linked to `MsmeProject` (optional)
- Employee (Contact)
- Date + start time + end time
- Duration minutes (auto-computed)
- Activity description (e.g. "Worked on user authentication flow")
- Billable (Boolean — if true, will be billed to the customer at the service's hourly rate)
- Billing rate override (optional — defaults to service's hourly rate)
- Billed (Boolean — once invoiced, marked as billed)
- Linked invoice (UniversalInvoice — once the timesheet is billed)

### 6.3 Project (MsmeProject)

For project-based services (e.g. a 3-month web development project with milestones).

- Project number (PRJ-00001 sequential)
- Linked to `MsmeService` (the service being delivered as a project)
- Customer (Contact)
- Title + scope description
- Total contract value
- Advance received (% / amount)
- Start date + due date + actual close date
- Status: `planned` → `in_progress` → `on_hold` → `completed` / `cancelled`
- Project manager (Contact — the employee owning the project)
- Milestones (1-to-N `MsmeProjectMilestone`)
- Linked timesheets (1-to-N)
- Linked invoices (1-to-N — usually one per milestone)
- Budget consumed (sum of all billable timesheets × hourly rate + expense)
- Budget remaining (contract value − budget consumed)
- Budget alert threshold (default 80% — when consumed ≥ 80%, alert the PM)

### 6.4 Project Milestone (MsmeProjectMilestone)

- Linked to `MsmeProject`
- Milestone number (1, 2, 3, ...)
- Name (e.g. "Requirements Sign-off", "Design Approval", "Alpha Release", "Beta Release", "Final Delivery")
- Description
- Due date + actual completed date
- Payment % (e.g. 25% on this milestone)
- Payment amount (computed from project.totalContractValue × payment%)
- Status: `pending` → `completed` / `skipped`
- Linked invoice (UniversalInvoice — auto-generated when milestone is completed)
- Linked timesheets (1-to-N)

### 6.5 Service Delivery (MsmeServiceDelivery)

For services that have a delivery step (e.g. training delivered at a customer's office, repair done at customer's site).

- Linked to `MsmeServiceRequest`
- Service delivered date + time
- Delivered by (Contact — the employee who delivered)
- Location (address + lat/lng)
- Delivery notes
- Customer signature (base64 image)
- Photos (JSON array of image URLs — before/after for repair services)
- Status: `delivered` / `cancelled` / `rescheduled`
- Linked invoice (auto-generated when status = `delivered`)

---

## 7. Trading Workflow (Persona: Trader Tara)

Tara's workflow is mostly covered by the existing kirana stack:

- InventoryItem (with multi-godown via StockMovement.godownId)
- Supplier + PurchaseRecord + PurchaseOrder + GoodsReceivedNote + PurchaseReturn
- UniversalInvoice (sale) + UniversalPayment (receipt)
- CustomerLedgerEntry (khaata)
- kirana-gst.ts (GST billing + e-invoice + e-way)
- kirana-bank.ts (banking reconciliation)
- kirana-customer-ledger.ts (khaata aging)

**New additions** for Tara:
- MsmeProductCategory (tree) — already covered in §4
- MsmeProduct + variants + images — already covered
- MsmePriceList (customer-segment pricing) — already covered
- kirana-festivals.ts (already exists) — for festival demand forecast
- ASSET catalog listing (Phase 3) — so consumers can browse her catalog

---

## 8. Compliance Requirements

### 8.1 Udyam Profile (MsmeUdyamProfile)

- Udyam number (UDYAM-XX-XX-XXXXXXXX — 19 chars, unique per tenant)
- Enterprise name + activity type (manufacturing / trading / services) + classification (micro / small / medium)
- NIC code (National Industry Classification 2008 — 5-digit code)
- Investment (₹) + turnover (₹) — auto-classifies into micro/small/medium
- Employment count
- Date of incorporation
- Aadhaar of proprietor / PAN of business
- Registered address + state + district
- Women-owned / SC-ST-owned / minority-owned flags (for priority sector benefits)
- Major activity description (free text)
- Last updated from Udyam portal (mock sync in dev, real sync in prod via Udyam Assist Platform API)

### 8.2 GST Compliance

- **GST billing** — reuse kirana-gst.ts (HSN/SAC, intra/inter-state CGST/SGST/IGST split, RCM, e-invoice for B2B ≥ ₹5cr, e-way bill for consignment ≥ ₹50K)
- **GSTR-1** (monthly outward supplies) + **GSTR-3B** (monthly summary) + **GSTR-4** (composition) + **GSTR-9** (annual return) — reuse kirana-gst-report.ts
- **e-Invoice IRP integration** — POST to `https://einvoice1.gst.gov.in/api/v1/...` for IRN + QR code (mock in dev, real in prod)
- **e-Way Bill NIC integration** — POST to `https://ewaybillgst.gov.in/api/v1/...` for Part A + Part B (mock in dev)

### 8.3 TDS/TCS (MsmeTdsChallan + MsmeTdsReturn)

- TDS sections (194C contract, 194I rent, 194J professional, 194H commission, 194Q purchase > ₹50L from single seller, 194R benefit, 192 salary, 194A interest, 194K mutual fund, 194Q vs 206C(1H) — buyer who pays TDS u/s 194Q doesn't pay TCS u/s 206C(1H) on same transaction)
- TDS challan (MsmeTdsChallan — Challan 281 for non-salary, 280 for salary, 282 for others)
- TDS returns (24Q salary Q1-Q4, 26Q non-salary Q1-Q4, 27Q NRI, 27EQ TCS)
- Auto-deduct TDS when paying a supplier with PAN (per section rate) — at the Bill payment step
- Generate Form 16A (per deductee quarterly) + Form 16 (per employee annual)

### 8.4 MSME Samadhaan (MsmeSamadhaanFiling)

- Form MSME-1 (half-yearly return for buyers with delayed payments to Micro/Small suppliers > 45 days) — for the BUYER MSME
- Form 457 (Supplier MSME files delayed payment case at Samadhaan portal under MSMED Act Section 17/18)
- Auto-track buyer payments due > 45 days → suggest filing Form MSME-1
- Auto-detect supplier MSME payments delayed > 45 days → suggest filing Form 457 + compute compound interest (3x bank rate per MSMED Act)
- Section 43B(h) of Income Tax Act — buyers who delay > 45 days lose the deduction (added by Finance Act 2023, effective AY 2024-25) — alert the buyer

### 8.5 Payroll Compliance

- PF (Provident Fund) — 12% employer + 12% employee on basic + DA (dearness allowance); file ECR (Electronic Challan cum Return) monthly
- ESI (Employees' State Insurance) — 3.25% employer + 0.75% employee on gross (only if gross ≤ ₹21,000/mo); file PSE (Periodic Statement of Employer) monthly
- TDS u/s 192 (salary) — standard deduction ₹50K + slab rates; file 24Q quarterly + Form 16 annually
- Professional Tax — state-specific slabs (Maharashtra ₹200, Karnataka ₹200, TN ₹210, West Bengal ₹200-3000 by salary slab, etc.)
- Form 16 (annual) + Form 16A (quarterly per deductee)
- Salary slip (monthly, English + Hindi option)

### 8.6 Banking Reconciliation

- Reuse kirana-bank.ts (BankAccount + CashbankTransaction)
- NEFT/RTGS/IMPS auto-reconcile via bank API (mock in dev — sweep CSV upload; prod via Bank Statement API)
- Cheque printing (pre-printed cheque format — axis/icici/hdfc/sbi templates)
- Payment advice (PDF — for NEFT/RTGS to supplier with break-up)

### 8.7 e-Invoice + e-Way Bill + DPDP Act

- e-Invoice mandatory for B2B turnover ≥ ₹5cr (Notification 10/2023-Central Tax, effective 1 Aug 2023)
- e-Way Bill mandatory for goods movement ≥ ₹50K (inter-state + most intra-state)
- DPDP Act 2023 (Digital Personal Data Protection Act) — consent required for storing customer personal data; right to erasure; data breach notification within 72h. **Reuse existing CustomerDataRequest flow** (from Phase 11 of MindStack).

---

## 9. AI Features

### 9.1 AI Cash Flow Forecast (MsmeCashFlowForecast)

- Forecasts next 30/60/90 days cash inflows + outflows
- Uses: historical payment patterns per debtor (avg days to pay), known upcoming payables (Bills not yet paid), expected receipts (UniversalInvoices not yet paid), recurring expenses (rent, salaries, electricity)
- Output: daily forecast of (inflow, outflow, net, cumulative_balance) for next 90 days
- Confidence: high (based on > 6 months history) / medium / low
- LLM narrative: Z.AI LLM summarizes the forecast as a Hindi/English paragraph ("Your cash flow looks tight on Oct 15-22 — receivable of ₹4L from Acme Corp is due on Oct 20, but rent + salaries of ₹3.5L are due Oct 5. Plan ahead.")

### 9.2 AI Smart Payment Reminders (MsmeAiReminderLog)

- Per-debtor escalation ladder:
  - Level 1 (due date): WhatsApp template "gentle reminder" — "Hi {{name}}, your invoice {{invno}} for ₹{{amount}} was due on {{duedate}}. Please pay via {{upi_link}}. Thank you."
  - Level 2 (3 days past due): WhatsApp template "firm reminder" — "Hi {{name}}, your invoice {{invno}} is 3 days overdue. Please pay ₹{{amount}} via {{upi_link}}. Reply with payment proof."
  - Level 3 (15 days past due): WhatsApp template "final notice" — "Final notice: ₹{{amount}} overdue for {{days}} days. We may initiate Samadhaan proceedings if not paid within 7 days."
  - Level 4 (30 days past due): Email + WhatsApp — formal letter with MSME Samadhaan reference + compound interest computation (3x bank rate)
  - Level 5 (60 days past due): Legal notice language (template) — pre-litigation notice under MSMED Act Section 18
- Auto-scheduled at each escalation level (cron checks daily)
- Escalation log (MsmeAiReminderLog) — per debtor per level per date

### 9.3 AI Invoice OCR (MsmeAiInvoiceOcr)

- Upload bill photo (camera/scan)
- Z.AI VLM extracts: supplier GSTIN, supplier name, invoice number, invoice date, HSN summary [{hsn, qty, taxableValue, cgstRate, sgstRate, igstRate, cgstAmount, sgstAmount, igstAmount}], subtotal, totalCGST, totalSGST, totalIGST, grandTotal, place of supply, reverse charge flag
- Confidence score (0-1)
- Status: pending_review → approved (creates Bill + auto-posts ITC debit via kirana-accounting) / rejected
- Bulk extract from ZIP (multiple bills at once)

### 9.4 WhatsApp Natural-Language Accounting (MsmeAiWaCommand)

- Customer (or owner's accountant) sends WhatsApp message to the business number
- Z.AI LLM parses intent → JSON `{ type: sale|expense|payment|receipt|report_query|unknown, party, amount, hsnOrSac?, gstRate?, paymentMethod?, category?, date?, reportType?, timeRange? }`
- Common phrases (Hindi + English + Hinglish):
  - "Sold ₹5000 to Acme Corp" / "Acme ko 5000 ka maal becha" → sale
  - "Paid ₹2000 rent" / "2000 rent pay kiya" → expense
  - "Received ₹10000 from Acme" → receipt
  - "Show me last month sales" / "pichhle mahine ki sales dikha" → report_query
- Auto-create UniversalInvoice (sale) / Expense (expense) / UniversalPayment (receipt) / generate report (report_query)
- Ambiguous → ask clarifying question ("Did you mean sale or expense?")

### 9.5 AI Vendor Negotiation Assistant (vendor-negotiation-service.ts)

- For each product the MSME buys from multiple suppliers, compute:
  - Last purchase date per supplier
  - Last price per supplier
  - Average price per supplier (last 12 months)
  - Min/max price per supplier
  - Total volume per supplier
- Suggest cheapest source: `{ supplierId, supplierName, lastPrice, savingsVsAverage, savingsPct }`
- Z.AI LLM generates a Hindi/English negotiation hint:
  - "Supplier A आपको बाकी suppliers से 12% कम दाम दे रहा है। आप फिर से उनसे best rate पूछ सकते हैं।"
  - "Supplier B की कीमतों में उतार-चढ़ाव ज़्यादा है — 3 महीने में ₹45 से ₹62 तक गई। अगर आप bulk order दें, तो ₹48 के आसपास lock कर लें।"
- Bulk scan: for all products purchased in last 90 days, suggest cheapest source — dashboard alert

### 9.6 Festival Demand Forecast (kirana-festivals.ts + new msme wrapper)

- Major Indian festivals + their demand spikes per category:
  - Diwali (Oct/Nov): sarees, gift items, sweets, firecrackers, electronics, gold, home decor
  - Eid (varies): garments, sweets, dry fruits, perfumes
  - Christmas (Dec): gifts, cakes, decor
  - Holi (Mar): colors, sweets, white garments
  - Raksha Bandhan (Aug): rakhis, sweets, gifts
  - Independence Day / Republic Day (Aug/Jan): flags, tricolor items
  - Wedding season (Oct-Jan + Feb-May): sarees, lehengas, jewelry, catering, decor
  - Onam (Aug/Sep): flowers, sarees, sweets (Kerala specific)
  - Pongal (Jan): sugarcane, sweets (TN specific)
- For each festival in next 60 days, suggest which products to stock up based on:
  - Historical sales during last year's same festival
  - Current inventory
  - Lead time from supplier
- Dashboard alert: "Diwali is in 45 days — stock up on Banarasi sarees (you sold 230 last Diwali; current stock: 12)"

### 9.7 Customer LTV Scoring (msme-customer-ltv-service.ts)

- For each customer (Contact), compute Lifetime Value:
  - Total revenue (sum of all paid invoices)
  - Total orders count
  - Average order value
  - First order date + last order date
  - Recency × Frequency × Monetary (RFM) score
  - LTV tier: `vip` (top 10%), `regular` (top 60%), `occasional` (top 90%), `at_risk` (no order in 180+ days)
- For VIP customers, suggest: loyalty offer, referral request
- For at_risk customers, suggest: win-back campaign (free shipping / discount)

---

## 10. Government Schemes + Eligibility (MsmeSchemeEligibility)

### 10.1 Schemes covered

| Code | Name | What it gives | Who's eligible |
|---|---|---|---|
| PMEGP | Prime Minister's Employment Generation Programme | Up to ₹50L (manufacturing) / ₹25L (services) subsidy; margin money 5-12.5% | Micro, new enterprise, project cost ≤ ₹50L manufacturing / ₹20L services |
| CLCSS | Credit Linked Capital Subsidy Scheme | 15% upfront capital subsidy on term loan for tech upgrade, max ₹1cr | Micro + Small, in manufacturing, with term loan from bank |
| CGTMSE | Credit Guarantee Fund Trust | Collateral-free loan up to ₹5cr (₹10L-5cr) | Micro + Small, with bank loan |
| STANDUP | Stand-Up India | Bank loan ₹10L-1cr for SC/ST + women entrepreneurs | SC/ST + women, ≥ 51% ownership |
| TUFS | Technology Upgradation Fund Scheme | 15% interest subsidy on textile machinery loan | Textile MSMEs |
| MUDRA | PM MUDRA Yojana | Shishu (≤₹50K) / Kishore (₹50K-5L) / Tarun (₹5L-10L) loan | Non-corporate, non-farm small business |
| ASPIRE | ASPIRE | Incubation + accelerator grants for innovation | Startups + MSMEs with innovative idea |
| INNOVATIVE | MSME Innovative Scheme | IP protection grant (₹1L), design grant (₹40K), R&D grant (₹15L) | MSMEs with innovation |

### 10.2 Eligibility checker

- Input: MsmeFinancialSnapshot (turnover, investment, employment, sector, classification, women-owned, SC-ST-owned, PAN, Udyam number, age of enterprise)
- For each scheme, compute:
  - eligibilityScore (0-100)
  - matchedCriteria (JSON array of met criteria)
  - missingCriteria (JSON array of unmet criteria)
  - suggestedAction (human-readable next step)
  - applyLink (government portal URL)
- Output: list of schemes sorted by score desc

### 10.3 Application assistant (MsmeMudraApplication + MsmePmegpApplication)

- Auto-prepare DPR (Detailed Project Report) from ERP financials:
  - Project cost breakdown (machinery + working capital + setup)
  - Expected turnover + profit for next 5 years
  - Employment generation (X direct + Y indirect jobs)
  - Market analysis (from ERP sales data — top customers, growth rate, market share estimate)
- Generate PDF (PDFKit or ReportLab) — submit-ready for bank / KVIC portal
- Track application status (draft → submitted → under_review → approved → disbursed)

---

## 11. ASSET Mobile App Integration

### 11.1 MSME storefront on ASSET

- A MSME tenant with `subType` configured appears on ASSET as a "Local Business" (manufacturing/trading/services)
- Storefront auto-generated from MsmeProduct + MsmeService catalog
- Categories from MsmeProductCategory drive the storefront navigation
- Products show: name, image, price (per current price list), MRP, discount, description, tags, attributes
- Services show: name, description, SAC, pricing model (fixed/hourly/per-day), duration, isBookable, "Book now" button
- ASSET consumer can: browse catalog, search, filter, add to cart (B2C) / request quote (B2B), place order, track order, pay via UPI, rate + review

### 11.2 B2B vs B2C catalog

- B2C (default): consumer sees the catalog with retail prices + can buy directly
- B2B: consumer (another business) sees the catalog with wholesale prices (if registered as B2B) + can request quote + bulk order

### 11.3 Order intake

- ASSET consumer places order → POST `/api/v1/msme/ecom/order` → creates MsmeEcomOrder → auto-creates UniversalInvoice (kind="invoice", status="draft") → MSME owner gets WhatsApp + dashboard notification
- MSME owner confirms / amends / rejects → ASSET consumer gets push notification
- After confirmation: payment via UPI (Razorpay / Cashfree) or COD
- Order fulfillment: MSME ships → e-way bill auto-generated (if turnover ≥ ₹5cr) → tracking ID → consumer gets push notification

### 11.4 Service booking on ASSET

- For services with `isBookable=true`, ASSET consumer can book a slot (reuses clinic appointment booking module from previous session — ClinicAppointment / ClinicSchedule models with service.linkedClinicDoctorId)
- 24h / 2h / 30min reminders via WhatsApp + ASSET push
- Post-service review prompt

### 11.5 Health camp / promotion broadcast

- MSME can broadcast a promotion / festival offer / new product launch via existing AssetPromotion system (Phase 2 free follower push + Phase 3 paid targeted promo)
- Reuses the entire AssetPromotion pipeline — no new code needed

---

## 12. Success Metrics

### 12.1 Phase 1 success metrics

- Udyam profile + classification is auto-computed from investment + turnover
- Product + service catalog can hold 10,000+ SKUs without performance degradation
- Category tree is 4 levels deep + filterable
- Price list allows 4+ customer segments per product
- GST billing works for both B2B (e-invoice) and B2C
- TDS auto-deducts per section rate on Bill payment
- MSME Samadhaan Form MSME-1 auto-filing suggestion fires when buyer payment is > 45 days due
- Multi-branch P&L consolidates in real time (WebSocket push)
- Owner mobile dashboard shows: today's sales, today's collections, today's expenses, pending approvals, debtor aging summary, top 5 SKUs sold today
- 12+ test cases pass (see Phase 1 testing requirements)

### 12.2 Phase 2 success metrics

- Payroll run for 35 employees completes in < 5 seconds
- BOM with 50 components computes standard cost correctly
- Work order auto-closes when completedQty ≥ plannedQty
- Shop floor wastage > 5% triggers cost-variance alert
- Job work 57F4 challan PDF generates correctly
- Service request SLA breach auto-detected + alert sent
- Timesheet auto-billing: billable timesheets create draft invoice at milestone completion
- Project budget consumed ≥ 80% triggers alert to PM
- AI invoice OCR extracts GSTIN + HSN summary with > 80% accuracy on clean bills
- WhatsApp "Sold ₹5000 to Acme Corp" creates UniversalInvoice + ledger entry in < 5 seconds
- Vendor negotiation hint displays savings % vs average
- 14+ test cases pass

### 12.3 Phase 3 success metrics

- Scheme eligibility checker correctly identifies PMEGP eligibility for a micro textile MSME
- MUDRA DPR PDF generates with all required fields
- Cash flow forecast for next 90 days has < 15% error margin (vs actuals)
- Smart payment reminder escalation ladder fires at correct days past due
- Festival demand forecast suggests correct SKU mix for Diwali
- Customer LTV correctly identifies VIP customers (top 10% by RFM)
- ASSET catalog shows 10,000+ products with image + price + description
- ASSET order creates UniversalInvoice within 2 seconds
- UPI AutoPay subscription tracking reconciles recurring mandates correctly
- 15+ test cases pass

### 12.4 Overall success metrics

- Lint clean (no errors, max 5 pre-existing warnings)
- Dev server healthy (200 OK on `/` in < 100ms)
- All test files pass (Phase 1: 12+; Phase 2: 14+; Phase 3: 15+; total 41+)
- No hydration mismatches
- No console errors on the dashboard
- All API routes return correct status codes (200/201/400/401/403/404/422/500)
- All new Prisma models pushed to SQLite dev DB without errors
- All new lib files compile without TypeScript errors
- All dashboard tabs render correctly on mobile (375px width) + desktop (1280px)
- ASSET catalog renders correctly on ASSET mobile app (Phase 3)

---

## 13. Risks + Mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| ABDM/ABHA integration requires government API access | High | Medium | Mock in dev; production via NHA-registered facility + X-Token auth |
| Z.AI VLM/LLM API rate limits | Medium | High | Cache responses per image; debounce rapid requests; fallback to rule-based parser for WhatsApp accounting |
| Prisma SQLite full-text search not as fast as PostgreSQL tsvector | High | Low | Limit to 10,000 SKUs in dev; document PostgreSQL migration in PROD |
| Multi-branch consolidation has race conditions | Medium | High | Use Prisma transactions + optimistic locking on StockMovement |
| TDS section rates change (Finance Act amendments) | High | Medium | Externalize rate config to JSON constant; version by FY |
| Udyam API not publicly available | High | Medium | Mock the verify call in dev; manual Udyam number entry in prod |
| e-Invoice IRP downtime | Low | High | Queue invoices; retry with exponential backoff; mark IRN-pending invoices for owner to retry |

---

## 14. Out of scope (for this PRD)

- Hospital Management System (HMS) — clinics covered in clinic-appointment-booking module
- Pharmacy ERP — covered in pharmacy-erp Phase 1-3
- Restaurant ERP — covered in restaurant module
- Salon ERP — covered in salon module
- Real Estate CRM — covered in real_estate module
- Multi-currency (USD/EUR) — INR only for now
- Multi-language UI in the dashboard — English + Hindi only for v1 (regional languages in v2)
- IFRS accounting standards — Indian GAAP only
- GST audit trail lock (FY lock) — covered but no separate audit-trail export to PDF (future)

---

## 15. Conclusion

The MSME vertical is the **biggest addressable segment** in MindStack AI's roadmap (76M+ businesses, 30% of GDP). With the v2 PRD adding a proper **catalog foundation** (categories + variants + price lists) + **service-provider workflows** (service requests + timesheets + projects + milestones) + **e-commerce catalog listing** on ASSET, this vertical becomes the **default starter ERP** for any Indian small business that doesn't fit the restaurant / salon / real_estate / pharmacy / clinic verticals.

The 3-phase master implementation prompt that follows is the detailed blueprint to build this end-to-end over 14-20 weeks.

**End of PRD v2.**
