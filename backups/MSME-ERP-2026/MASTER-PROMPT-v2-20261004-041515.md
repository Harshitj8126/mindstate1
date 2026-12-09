# MSME-ERP-MASTER-PROMPT-2026 (v2 — Catalog + Service Provider aware)

> **PASTE EACH PHASE INTO A FRESH MINDSTACK AI CODING SESSION.**
> **Pre-requisite:** Read `/home/z/my-project/backups/MSME-ERP-2026/PRD-v2.md` first to understand the 3 personas (Manufacturer Manoj / Trader Tara / Service-provider Sunita), the catalog model, and the activity-type taxonomy.
> **Stack:** Next.js 16, Prisma (SQLite dev / PostgreSQL prod), shadcn/ui, z-ai-web-dev-sdk for AI (VLM/LLM/ASR), Firebase for consumer auth, WhatsApp via whatsapp-service.ts.
> **Reuse:** All kirana models + lib files. Do NOT duplicate UniversalInvoice / InventoryItem / Supplier / Bill / BankAccount / JournalEntry / ChartOfAccounts / FinancialPeriod / Expense / ExpenseCategory / CashbankTransaction / PurchaseOrder / GoodsReceivedNote / PurchaseReturn / StockMovement / CustomerLedgerEntry. Reuse kirana-gst / kirana-accounting / kirana-bank / kirana-bills / kirana-customer-ledger / kirana-purchase-orders / kirana-purchase-returns / kirana-reports / kirana-inventory / kirana-barcode / kirana-festivals / kirana-demand-forecast / kirana-bill-vision / kirana-ai-tools / kirana-audit-log / kirana-voice-input / kirana-invoice / kirana-image-preprocessor / ocr-service / gst-config / kirana-gst-report.
> **Naming conventions:**
> - All new Prisma models prefixed `Msme*` (e.g. `MsmeProductCategory`, `MsmeProduct`, `MsmeService`, `MsmeBom`, `MsmeWorkOrder`, `MsmeServiceRequest`, `MsmeUdyamProfile`, `MsmeTdsChallan`, `MsmePayrollRun`, `MsmeMudraApplication`).
> - All new lib files under `src/lib/msme-erp/`.
> - All new API routes under `src/app/api/v1/msme/`.
> - All new dashboard tabs under `src/app/(dashboard)/[tenant]/msme/`.
> - All new tests under `tests/phase1-msme-erp.test.ts` / `tests/phase2-msme-growth.test.ts` / `tests/phase3-msme-premium.test.ts`.
> - All new dashboard components under `src/components/msme-tab/`.

---

## PHASE 1 — Catalog + Compliance + Accounting Core (4-6 weeks, ~5,000 LOC)

**Goal:** Turn the empty `businessType="msme"` slot into a usable starter ERP for all 3 personas (Manufacturer Manoj / Trader Tara / Service-provider Sunita). Add a **product + service catalog** foundation (categories, products, variants, images, price lists, services). Add the **activity-type-aware dashboard** that shows different tabs based on `MsmeActivityProfile.activityType`. Add Udyam profile + double-entry accounting (reuse kirana) + GST billing + inventory + banking + MSME Samadhaan + TDS + multi-branch + owner mobile dashboard.

### 1.1 Extend `Tenant` with `msmeSubType` (additive field — no breaking change)

Append to `Tenant` (after the existing `subType` field added by clinic work):

```prisma
// For businessType === "msme": null = generic MSME (works for all);
// "manufacturing" / "trading" / "services" pre-filters the dashboard's default
// tabs. A MSME can have multiple sub-types — we store them as a JSON array on
// `msmeActivityTypes` below. `msmeSubType` is the primary sub-type (used for
// default tab ordering). The full set is on `msmeActivityTypes`.
msmeSubType          String?
msmeActivityTypes    String?  // JSON array: ["manufacturing","trading","services"]
```

### 1.2 New Prisma models (append at end of schema.prisma)

```prisma
// ─── MSME Phase 1: Catalog + Udyam + branches + TDS + Samadhaan ────────────────

// Activity profile — what kind of MSME is this?
// One row per tenant (unique on tenantId). Drives the dashboard tab order +
// default workflow (manufacturing shows BOM/Work Orders; services shows Service
// Requests/Timesheets; trading shows Catalog/Inventory).
model MsmeActivityProfile {
  id                  String   @id @default(cuid())
  tenantId            String   @unique
  primaryActivityType String   // manufacturing|trading|services
  subTypes            String   // JSON array: ["auto_ancillary","engineering"] (sub-types within primary)
  secondaryActivities String?  // JSON array: ["trading"] — activities beyond primary
  // NIC code (National Industry Classification 2008) — 5-digit
  nicCode             String?
  nicDescription      String?
  classification      String   @default("micro") // micro|small|medium (auto-computed from investment + turnover)
  investmentInr       Float    @default(0)  // total investment in plant+machinery/equipment (₹)
  turnoverInr         Float    @default(0)  // annual turnover (₹)
  employmentCount     Int      @default(0)
  womenOwned          Boolean  @default(false)
  scStOwner           Boolean  @default(false)
  minorityOwned       Boolean  @default(false)
  dateOfIncorporation DateTime?
  proprietorAadhaar   String?  // hashed
  businessPan         String?
  // Registered address
  address             String?
  state               String?
  district            String?
  pincode             String?
  // Audit
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  tenant              Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([primaryActivityType])
  @@index([classification])
}

// Udyam registration profile. One per tenant.
model MsmeUdyamProfile {
  id              String   @id @default(cuid())
  tenantId        String   @unique
  udyamNumber     String   @unique  // UDYAM-XX-XX-XXXXXXXX (19 chars)
  enterpriseName  String
  activityType    String   // manufacturing|trading|services (mirrors MsmeActivityProfile.primaryActivityType)
  classification  String   // micro|small|medium
  sectorCode      String?  // NIC 5-digit
  sectorName      String?
  investmentCr    Float    @default(0)
  turnoverCr     Float    @default(0)
  employmentCount Int      @default(0)
  udyamRegisteredAt DateTime?
  lastSyncedAt    DateTime?
  isActive        Boolean  @default(true)
  // Raw Udyam portal data (JSON snapshot from Udyam Assist Platform API)
  rawJson         String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([udyamNumber])
  @@index([classification])
}

// Multi-branch setup. A MSME can have multiple branches (production unit, sales
// office, godown). Each branch has its own inventory + Godown IDs.
// Reuses existing `Godown` from kirana (if exists) — else use this model.
model MsmeBranch {
  id              String   @id @default(cuid())
  tenantId        String
  branchCode      String   // BR-001
  name            String   // "Pune Factory", "Mumbai Sales Office"
  branchType      String   @default("factory") // factory|sales_office|godown|warehouse|head_office
  address         String?
  state           String?
  gstin           String?  // state-specific GSTIN (each state needs separate GST reg if registered)
  contactPerson   String?
  contactPhone    String?
  isActive        Boolean  @default(true)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@unique([tenantId, branchCode])
  @@index([tenantId])
  @@index([branchType])
}

// ─── Catalog: Product Category Tree ─────────────────────────────────────────

// Hierarchical category tree. parentId = null means root. Up to 4 levels deep.
// Per-category HSN + GST defaults (inheritable by products).
model MsmeProductCategory {
  id              String   @id @default(cuid())
  tenantId        String
  parentId        String?  // self-ref (null = root)
  name            String   // "Textile" / "Saree" / "Banarasi Silk"
  slug            String   // URL-friendly: "banarasi-silk"
  description     String?
  level           Int      @default(1) // 1=root, 2, 3, 4
  // Inheritable defaults for products
  defaultHsnCode  String?
  defaultGstRate  Float?
  defaultUnitOfMeasure String?  // piece|kg|litre|metre|dozen|carton|box|pack
  // UI
  imageUrl        String?
  icon            String?  // emoji or icon name
  sortOrder       Int      @default(0)
  isActive        Boolean  @default(true)
  // SEO
  metaTitle       String?
  metaDescription String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  parent          MsmeProductCategory? @relation("CategoryTree", fields: [parentId], references: [id], onDelete: SetNull)
  children        MsmeProductCategory[] @relation("CategoryTree")
  products        MsmeProduct[]
  services        MsmeService[]
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@unique([tenantId, slug])
  @@index([tenantId, parentId])
  @@index([tenantId, level])
  @@index([isActive])
}

// ─── Catalog: Product ────────────────────────────────────────────────────────

// A product is what the MSME sells. Linked to InventoryItem (the SKU-level
// stock record). A service product has inventoryItemId = null.
model MsmeProduct {
  id                String   @id @default(cuid())
  tenantId          String
  categoryId        String   // FK to MsmeProductCategory
  inventoryItemId   String?  // FK to InventoryItem (optional — service products have no inventory)
  // Identity
  name              String
  slug              String   // URL-friendly
  description       String?  // long description (markdown)
  shortDescription  String?  // 1-line summary
  brand             String?
  manufacturer      String?
  model             String?
  skuCode           String?  // internal SKU
  barcode           String?
  // Pricing
  mrp               Float?   // Maximum Retail Price (incl. all taxes)
  salePrice         Float    @default(0)  // default selling price (excl. GST)
  costPrice         Float?   // cost price (for margin calculation)
  wholesalePrice    Float?   // wholesale price (default)
  distributorPrice  Float?   // distributor price (default)
  // Tax
  hsnCode           String?  // inherits from category, override-able
  gstRate           Float?  // inherits from category, override-able
  // Unit
  unitOfMeasure     String   @default("piece")  // piece|kg|litre|metre|dozen|carton|box|pack
  packSize          String?  // "100g", "1L", "500ml"
  // Inventory (only if linked to InventoryItem)
  reorderLevel      Float    @default(10)
  reorderQty        Float    @default(50)
  reservedStock     Float    @default(0)
  // Tags + attributes
  tags              String?  // JSON array: ["silk","handwoven","wedding"]
  attributes        String?  // JSON: { material:"silk", width:"5.5m", weight:"650g" }
  // Returnable + warranty + perishable
  isReturnable      Boolean  @default(true)
  returnWindowDays  Int      @default(7)
  warrantyMonths    Int      @default(0)
  isPerishable      Boolean  @default(false)
  shelfLifeDays     Int?
  // SEO + ASSET listing
  metaTitle         String?
  metaDescription   String?
  isSearchable      Boolean  @default(true)  // appears in ASSET catalog search
  // Active
  isActive          Boolean  @default(true)
  // Sort
  sortOrder         Int      @default(0)
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  category          MsmeProductCategory @relation(fields: [categoryId], references: [id])
  inventoryItem     InventoryItem? @relation(fields: [inventoryItemId], references: [id], onDelete: SetNull)
  variants          MsmeProductVariant[]
  images            MsmeProductImage[]
  priceLists        MsmePriceList[]
  tenant            Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@unique([tenantId, slug])
  @@index([tenantId, categoryId])
  @@index([tenantId, isActive])
  @@index([skuCode])
  @@index([barcode])
}

// Product variants — color / size / style / grade / capacity / length / weight.
// Each variant is its own InventoryItem (for stock tracking per variant).
model MsmeProductVariant {
  id              String   @id @default(cuid())
  tenantId        String
  productId       String
  variantName     String   // "Red / Large" / "Steel / 1.5m"
  variantSkuCode  String?
  variantBarcode String?
  // Variant attributes (JSON): { color:"red", size:"L", style:"regular" }
  attributesJson  String
  // Variant-level price override (null = inherit from product)
  mrp             Float?
  salePrice       Float?
  costPrice       Float?
  // Variant-level inventory (each variant is its own InventoryItem)
  inventoryItemId String?  // FK to InventoryItem
  // Variant image (optional — falls back to product images)
  imageId         String?
  isActive        Boolean  @default(true)
  sortOrder       Int      @default(0)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  product         MsmeProduct @relation(fields: [productId], references: [id], onDelete: Cascade)
  inventoryItem   InventoryItem? @relation(fields: [inventoryItemId], references: [id], onDelete: SetNull)
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, productId])
  @@index([variantSkuCode])
}

// Multiple images per product. One isPrimary per product.
model MsmeProductImage {
  id              String   @id @default(cuid())
  tenantId        String
  productId       String
  imageUrl        String   // S3 / cloud storage URL
  altText         String?
  width           Int?
  height          Int?
  fileSizeBytes   Int?
  sortOrder       Int      @default(0)
  isPrimary       Boolean  @default(false)
  createdAt       DateTime @default(now())
  product         MsmeProduct @relation(fields: [productId], references: [id], onDelete: Cascade)
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, productId])
  @@index([isPrimary])
}

// ─── Catalog: Service ─────────────────────────────────────────────────────────

// A service is what a service-provider MSME sells. NOT linked to InventoryItem
// (services are not stock). Linked to MsmeProductCategory (services can be
// categorized too — e.g. "IT Services > Web Development").
model MsmeService {
  id                  String   @id @default(cuid())
  tenantId            String
  categoryId          String   // FK to MsmeProductCategory
  name                String
  slug                String
  description         String?
  shortDescription    String?
  // Tax
  sacCode             String?  // Service Accounting Code (9983 IT, 9985 consulting, 9987 healthcare, etc.)
  gstRate             Float?   // mostly 18% but 0% for education/healthcare
  // Pricing model
  pricingModel        String   @default("fixed") // fixed|hourly|per_day|per_session|per_project|retainer_monthly
  defaultPrice        Float    @default(0) // interpreted per pricingModel
  defaultDurationMinutes Int  @default(60)  // for booking slots
  // SLA
  slaResponseTimeMins Int      @default(60)  // response SLA
  slaResolutionTimeMins Int   @default(1440) // resolution SLA (24h default)
  // Booking
  isBookable          Boolean  @default(false) // bookable via ASSET/WhatsApp
  requiresPrePayment  Boolean  @default(false)
  // Catalog
  tags                String?  // JSON array
  attributes         String?  // JSON
  imageUrl            String?
  metaTitle           String?
  metaDescription     String?
  isSearchable        Boolean  @default(true)
  isActive            Boolean  @default(true)
  sortOrder           Int      @default(0)
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  category            MsmeProductCategory @relation(fields: [categoryId], references: [id])
  priceLists          MsmePriceList[]
  tenant              Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@unique([tenantId, slug])
  @@index([tenantId, categoryId])
  @@index([tenantId, isActive])
  @@index([pricingModel])
}

// ─── Catalog: Price List (customer-segment-based pricing) ────────────────────

model MsmePriceList {
  id              String   @id @default(cuid())
  tenantId        String
  // Polymorphic — links to either MsmeProduct or MsmeService
  productId       String?
  serviceId      String?
  name            String   // "Wholesale", "Distributor North Zone", "Festival Special"
  customerSegment String   // retail|wholesale|distributor|b2b_reseller|govt_institution|walker_in|festival
  // Effective date range
  effectiveFrom   DateTime
  effectiveUntil  DateTime?
  // Discount
  discountType    String   // percentage|flat_amount|override_price
  discountValue   Float    @default(0)
  // Min order qty (e.g. wholesale price valid only for qty ≥ 10)
  minOrderQty     Float    @default(0)
  // Final computed price (cached for fast lookup)
  computedPrice   Float    @default(0)
  isActive        Boolean  @default(true)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  product         MsmeProduct? @relation(fields: [productId], references: [id], onDelete: Cascade)
  service         MsmeService? @relation(fields: [serviceId], references: [id], onDelete: Cascade)
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, productId])
  @@index([tenantId, serviceId])
  @@index([customerSegment])
  @@index([effectiveFrom, effectiveUntil])
}

// ─── Compliance: TDS + Samadhaan ─────────────────────────────────────────────

model MsmeTdsChallan {
  id              String   @id @default(cuid())
  tenantId        String
  challanNumber   String   // BSR+challan date+serial (auto from bank)
  challanDate     DateTime
  sectionCode     String   // 194C|194I|194J|194H|194Q|194R|192|194A|194K
  sectionName     String   // "TDS on contract", "TDS on rent", etc.
  deducteeCount   Int      @default(0)
  totalAmount     Float    @default(0)
  tdsAmount       Float    @default(0)
  status          String   @default("draft") // draft|filed|acknowledged
  bankRefNumber   String?
  filedAt        DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, challanDate])
  @@index([sectionCode])
  @@index([status])
}

model MsmeTdsReturn {
  id              String   @id @default(cuid())
  tenantId        String
  returnType      String   // 24Q|26Q|27Q|27EQ
  quarter         Int      // 1-4
  fy              String   // "2024-25"
  deductorTan      String?
  totalDeductees  Int      @default(0)
  totalTds        Float    @default(0)
  status          String   @default("draft") // draft|filed|acknowledged
  ackNumber       String?
  filedAt         DateTime?
  // JSON: per-deductee entries [{deducteePAN, deducteeName, sectionCode, amountPaid, tdsDeducted, challanId}]
  entriesJson    String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, returnType, fy, quarter])
  @@index([status])
}

model MsmeSamadhaanFiling {
  id              String   @id @default(cuid())
  tenantId        String
  filingType      String   // form_msme1|form_457|section_43b_alert
  // For Form MSME-1 (buyer filing): list of Micro/Small suppliers with delayed payments
  // For Form 457 (supplier filing): the buyer who delayed payment + amount + interest
  referenceInvoiceId String?  // FK to UniversalInvoice (the delayed invoice)
  buyerSupplierId String?    // FK to Contact
  delayDays       Int
  invoiceAmount   Float
  interestAmount  Float?    // compound interest at 3x bank rate
  totalClaim      Float?
  status          String   @default("draft") // draft|filed|acknowledged|rejected
  filedAt         DateTime?
  ackNumber       String?
  notes           String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, filingType])
  @@index([status])
}
```

### 1.3 Lib file specs (under `src/lib/msme-erp/`)

**1.3.1 `activity-profile-service.ts` (~150 LOC)** — Manage the activity-type profile.
- `setActivityProfile(tenantId, input: { primaryActivityType, subTypes[], secondaryActivities[]?, nicCode?, investmentInr, turnoverInr, employmentCount, womenOwned, scStOwner, dateOfIncorporation, proprietorAadhaar?, businessPan?, address?, state?, district?, pincode? })` → upserts `MsmeActivityProfile`. Auto-computes `classification` per 2020 revised definition: Micro = investment ≤ ₹1cr & turnover ≤ ₹5cr; Small = investment ≤ ₹10cr & turnover ≤ ₹50cr; Medium = investment ≤ ₹50cr & turnover ≤ ₹250cr. Returns the profile.
- `getActivityProfile(tenantId)` → `MsmeActivityProfile | null`
- `computeClassification(investmentInr, turnoverInr)` → "micro" | "small" | "medium"
- `getDashboardTabs(tenantId)` → returns the ordered list of dashboard tabs based on `primaryActivityType` + `secondaryActivities`. E.g. for manufacturer+trader: `["dashboard","products","bom","work_orders","inventory","gst","banking","payroll","reports","ai_insights","asset_catalog"]`. For services only: `["dashboard","services","service_requests","projects","timesheets","customers","gst","banking","payroll","reports","ai_insights","asset_catalog"]`.

**1.3.2 `udyam-service.ts` (~180 LOC)** — Udyam profile CRUD + mock verify.
- `setUdyamProfile(tenantId, input: { udyamNumber, enterpriseName, activityType, investmentCr, turnoverCr, employmentCount })` → upserts `MsmeUdyamProfile`. Validates udyamNumber format `^UDYAM-[A-Z]{2}-\d{2}-\d{8}$`. Computes classification from investment + turnover (per 2020 revised definition). Returns the profile.
- `getUdyamProfile(tenantId)` → `MsmeUdyamProfile | null`
- `verifyUdyamNumber(udyamNumber)` → in dev: mock verification (any 19-char format-valid number is "verified"). In prod: POST to Udyam Assist Platform API. Returns `{ verified: boolean, nameFromPortal?, activityFromPortal?, error? }`.
- `syncFromUdyamPortal(tenantId)` → re-fetches the latest data from Udyam portal (mock in dev: just updates `lastSyncedAt`). Returns the updated profile.

**1.3.3 `branch-service.ts` (~120 LOC)** — Multi-branch CRUD.
- `createBranch(tenantId, input: { branchCode, name, branchType, address?, state?, gstin?, contactPerson?, contactPhone? })` → `MsmeBranch` (validates branchCode uniqueness per tenant).
- `getBranches(tenantId, branchType?)` → `MsmeBranch[]`
- `updateBranch(tenantId, branchId, patch)` → `MsmeBranch`
- `deactivateBranch(tenantId, branchId)` → sets `isActive=false`. Refuses if the branch has un-reconciled StockMovements or open UniversalInvoices (returns 422 with explanation).

**1.3.4 `category-service.ts` (~250 LOC)** — Product category tree CRUD.
- `createCategory(tenantId, input: { parentId?, name, slug, description?, defaultHsnCode?, defaultGstRate?, defaultUnitOfMeasure?, imageUrl?, icon?, sortOrder?, metaTitle?, metaDescription? })` → `MsmeProductCategory`. Auto-computes `level` from parentId (parent.level + 1, or 1 if root). Validates slug uniqueness per tenant. Returns the category.
- `getCategoryTree(tenantId, includeInactive = false)` → returns the full tree as nested JSON. Each node has `children[]`. Uses a single query + assembles in memory (avoid N+1).
- `getCategoryPath(tenantId, categoryId)` → returns the path from root to this category as an array (e.g. `["Textile", "Saree", "Banarasi Silk"]`).
- `updateCategory(tenantId, categoryId, patch)` → updates allowed fields (name, description, defaults, imageUrl, icon, sortOrder, metaTitle, metaDescription, isActive). Refuses to change `parentId` if the category has products (return 422 with "Cannot move a category with products").
- `deleteCategory(tenantId, categoryId)` → refuses if the category has products or subcategories. Returns 422 with explanation if blocked. Otherwise soft-deletes (isActive=false).
- `getCategoryBySlug(tenantId, slug)` → `MsmeProductCategory | null`

**1.3.5 `product-service.ts` (~400 LOC)** — Product CRUD + variant + image + search.
- `createProduct(tenantId, input: { categoryId, name, slug, description?, shortDescription?, brand?, manufacturer?, model?, skuCode?, barcode?, mrp?, salePrice, costPrice?, wholesalePrice?, distributorPrice?, hsnCode?, gstRate?, unitOfMeasure?, packSize?, reorderLevel?, reorderQty?, tags?, attributes?, isReturnable?, returnWindowDays?, warrantyMonths?, isPerishable?, shelfLifeDays?, metaTitle?, metaDescription?, isSearchable?, isActive? })` → `MsmeProduct`. Inherits HSN/GST/unit from category if not provided. Validates slug uniqueness. If `inventoryItemId` not provided, optionally creates a linked `InventoryItem` (only if the MSME has inventory tracking enabled — for service MSMEs, skip).
- `getProducts(tenantId, filter: { categoryId?, search?, brand?, tags?, isActive?, page, pageSize, sortBy? })` → paginated list. `search` uses SQLite LIKE on name + description + tags + skuCode + barcode. `sortBy` options: `relevance`, `price_asc`, `price_desc`, `newest`, `best_selling` (best_selling requires joins to UniversalInvoiceItem — expensive in SQLite; for dev, fallback to `newest`). Returns `{ products, total, page, pageSize }`.
- `getProductDetail(tenantId, productId)` → `MsmeProduct` with all variants + images + priceLists + category path.
- `updateProduct(tenantId, productId, patch)` → updates allowed fields. Auto-updates the linked `InventoryItem` (if `mrp`/`salePrice`/`reorderLevel` changed → sync to InventoryItem).
- `deleteProduct(tenantId, productId)` → soft-delete (isActive=false). Refuses if the product has active UniversalInvoiceItem entries in last 90 days (return 422 with "Cannot delete a product with recent sales").
- `bulkImportProducts(tenantId, csvData)` → parses CSV (name, sku, category, hsn, gst, mrp, salePrice, costPrice, unit). Creates/updates products in batch. Returns `{ created, updated, errors[] }`.
- `bulkExportProducts(tenantId, filter?)` → returns CSV string.

**1.3.6 `product-variant-service.ts` (~150 LOC)** — Variant CRUD.
- `createVariant(tenantId, input: { productId, variantName, variantSkuCode?, variantBarcode?, attributesJson, mrp?, salePrice?, costPrice?, inventoryItemId?, imageId?, isActive? })` → `MsmeProductVariant`. If `inventoryItemId` not provided AND the product has inventory tracking, creates a linked `InventoryItem` for this variant (with the variant's SKU + barcode).
- `getVariants(tenantId, productId)` → `MsmeProductVariant[]`
- `updateVariant(tenantId, variantId, patch)` → updates allowed fields.
- `deleteVariant(tenantId, variantId)` → soft-delete. Refuses if the variant has stock (currentStock > 0 on linked InventoryItem).

**1.3.7 `product-image-service.ts` (~80 LOC)** — Multi-image CRUD.
- `addImage(tenantId, input: { productId, imageUrl, altText?, width?, height?, fileSizeBytes?, sortOrder?, isPrimary? })` → `MsmeProductImage`. If `isPrimary=true`, demotes any other primary image for the same product to `isPrimary=false`.
- `getImages(tenantId, productId)` → `MsmeProductImage[]` sorted by sortOrder
- `updateImage(tenantId, imageId, patch)` → updates altText, sortOrder, isPrimary
- `deleteImage(tenantId, imageId)` → hard delete (image files in S3 are managed by the existing file-upload service).
- `setPrimaryImage(tenantId, productId, imageId)` → demotes others + promotes this one.

**1.3.8 `service-catalog-service.ts` (~250 LOC)** — Service catalog CRUD.
- `createService(tenantId, input: { categoryId, name, slug, description?, shortDescription?, sacCode?, gstRate?, pricingModel, defaultPrice, defaultDurationMinutes?, slaResponseTimeMins?, slaResolutionTimeMins?, isBookable?, requiresPrePayment?, tags?, attributes?, imageUrl?, metaTitle?, metaDescription?, isSearchable?, isActive? })` → `MsmeService`. Validates slug uniqueness. If `isBookable=true` and the tenant has `subType="clinic"` already, optionally creates a linked `ClinicService` (for appointment booking re-use). Returns the service.
- `getServices(tenantId, filter: { categoryId?, pricingModel?, isActive?, search?, page, pageSize })` → paginated list.
- `getServiceDetail(tenantId, serviceId)` → `MsmeService` with priceLists + category.
- `updateService(tenantId, serviceId, patch)` → updates allowed fields.
- `deleteService(tenantId, serviceId)` → soft-delete. Refuses if the service has active MsmeServiceRequest entries in last 90 days.

**1.3.9 `price-list-service.ts` (~200 LOC)** — Customer-segment pricing.
- `createPriceList(tenantId, input: { productId?, serviceId?, name, customerSegment, effectiveFrom, effectiveUntil?, discountType, discountValue, minOrderQty? })` → `MsmePriceList`. Validates that exactly one of `productId` / `serviceId` is set. Computes `computedPrice` based on `discountType`:
  - `percentage`: `computedPrice = basePrice × (1 - discountValue/100)` (basePrice = product.salePrice or service.defaultPrice)
  - `flat_amount`: `computedPrice = basePrice - discountValue`
  - `override_price`: `computedPrice = discountValue` (the discountValue IS the final price)
- `getPriceLists(tenantId, filter: { productId?, serviceId?, customerSegment?, isActive? })` → list.
- `getActivePriceFor(tenantId, productIdOrServiceId, customerSegment, qty, date = today)` → returns the active computed price for this customer segment + qty + date. Filters by `effectiveFrom <= date < effectiveUntil` AND `minOrderQty <= qty`. If multiple price lists match, picks the one with the lowest `computedPrice`. Falls back to product.salePrice / service.defaultPrice if no price list matches.
- `updatePriceList(tenantId, priceListId, patch)` → updates allowed fields.
- `expirePriceList(tenantId, priceListId)` → sets `effectiveUntil = now`.

**1.3.10 `catalog-search-service.ts` (~150 LOC)** — Cross-catalog search.
- `searchCatalog(tenantId, query: { search?, categoryId?, categoryIds[]?, priceMin?, priceMax?, tags[]?, attributes?, unitOfMeasure?, brand?, isActiveOnly = true, page, pageSize, sortBy })` → unified search across `MsmeProduct` AND `MsmeService` matching the filters. Returns `{ results: [{type: "product"|"service", id, name, slug, price, imageUrl, categoryName}], total, page, pageSize }`.
- `searchSuggestions(tenantId, query, limit = 10)` → returns top N suggestions (name + slug + type) for auto-complete UI.
- `getCategoryFacets(tenantId, search?)` → returns category tree filtered by products/services that match `search` (for faceted search UI — shows category counts).

**1.3.11 `tds-service.ts` (~280 LOC)** — TDS deduction + challan + return.
- `deductTds(tenantId, input: { billId, sectionCode, deducteeContactId, amountPaid, tdsRatePct })` → computes `tdsAmount = amountPaid × tdsRatePct / 100` (per section rate from `TDS_SECTION_RATES` constant). Creates a `MsmeTdsChallan` row linked to the Bill. Updates the Bill's `tdsDeducted` field. Returns the challan.
- `getTdsChallans(tenantId, filter: { sectionCode?, dateRange? })` → list.
- `prepareTdsReturn(tenantId, input: { returnType, quarter, fy })` → aggregates all TDS challans in that quarter by returnType (24Q = salary, 26Q = non-salary, 27Q = NRI, 27EQ = TCS). Creates `MsmeTdsReturn` in status="draft" with `entriesJson` populated.
- `fileTdsReturn(tenantId, returnId)` → mock: marks status="filed", generates ack number. Prod: POST to TRACES API.
- `generateForm16A(tenantId, deducteeContactId, quarter, fy)` → PDF URL with Form 16A (per-deductee quarterly TDS certificate).
- `getTdsSectionRates()` → returns the TDS section rates map (194C: 1%, 194I: 10%, 194J: 10%, 194H: 5%, 194Q: 0.1%, 194R: 10%, 192: slab, 194A: 10%, 194K: 10%). Externalized in a JSON constant + versioned by FY.

**1.3.12 `samadhaan-service.ts` (~200 LOC)** — MSME Samadhaan auto-filing.
- `checkDelayedPayments(tenantId, asOfDate = today)` → for the buyer case (the MSME is a buyer of services from Micro/Small suppliers): scans all `Bill` rows where `paymentStatus != "paid"` and `paymentDueDate + 45 days < asOfDate`. Returns list of `{ billId, supplierName, supplierUdyam?, invoiceAmount, delayDays }`. For each, suggests filing Form MSME-1.
- `checkDelayedReceipts(tenantId, asOfDate = today)` → for the supplier case (the MSME is a supplier to a buyer who delayed): scans all `UniversalInvoice` rows where `paymentStatus != "paid"` and `dueAt + 45 days < asOfDate`. Returns list of `{ invoiceId, customerName, customerUdyam?, invoiceAmount, delayDays, compoundInterest }` where `compoundInterest = invoiceAmount × (3 × bankRate) × (delayDays / 365)`. For each, suggests filing Form 457.
- `createFormMsme1(tenantId, input: { period: "apr-sep" | "oct-mar", fy })` → aggregates all delayed supplier payments in the period. Creates `MsmeSamadhaanFiling` with `filingType="form_msme1"`. Returns the filing with a PDF URL (MCA format).
- `createForm457(tenantId, input: { referenceInvoiceId })` → creates `MsmeSamadhaanFiling` with `filingType="form_457"` for the specific delayed invoice. Computes `interestAmount` + `totalClaim`. Returns the filing with a PDF URL.
- `checkSection43BhAlert(tenantId)` → for buyer MSMEs: scans all Bills where `paymentDueDate + 45 days < today` AND the buyer hasn't paid. Returns alert list — "You will lose the deduction u/s 43B(h) for invoice X if not paid within FY".
- `fileFiling(tenantId, filingId)` → marks status="filed", mock ack number. Prod: POST to Samadhaan portal API.

**1.3.13 `multi-branch-consolidation-service.ts` (~200 LOC)** — Cross-branch P&L + GST consolidation.
- `getConsolidatedPnl(tenantId, input: { startDate, endDate, branchIds[]? })` → aggregates `UniversalInvoice` (revenue) + `Bill` (cost) + `Expense` across all branches in the date range. Returns `{ revenue, cost, expenses, grossProfit, netProfit, byBranch: [{ branchId, name, revenue, cost, expenses, netProfit }] }`.
- `getConsolidatedGstr(tenantId, input: { month, fy, branchIds[]? })` → aggregates GSTR-1 outward supplies across branches. Returns consolidated HSN summary + total tax. (Note: in production, each branch with a different state GSTIN files its own GSTR-1 separately. The "consolidated" view is for owner-level visibility only.)
- `getConsolidatedInventory(tenantId, filter: { productId?, branchIds[]? })` → aggregates InventoryItem.stockQuantity + StockMovement across branches. Returns `{ totalStock, byBranch: [{ branchId, name, stock, lastMovementAt }] }`.
- `getMultiBranchStockMovement(tenantId, filter: { productId?, fromBranchId?, toBranchId?, dateRange? })` → list of StockMovements between branches (StockMovement.reason = "branch_transfer").

**1.3.14 `owner-dashboard-service.ts` (~150 LOC)** — Owner mobile dashboard.
- `getOwnerDashboard(tenantId, date = today)` → returns `{ todaySales, todayCollections, todayExpenses, pendingApprovals: [{type, id, label}], debtorAgingSummary: {0-30, 31-60, 61-90, >90}, top5SkusSoldToday: [{productId, name, qty, revenue}], lowStockAlerts: [{productId, name, currentStock, reorderLevel}], festivalsInNext30Days: [{name, daysLeft, recommendedStockupProducts[]}] }`. Reuses kirana-customer-ledger for debtorAging + kirana-festivals for festival recommendations.

### 1.4 API route specs (all under `src/app/api/v1/msme/`)

```
# Activity profile
POST   /api/v1/msme/activity-profile              → setActivityProfile
GET    /api/v1/msme/activity-profile              → getActivityProfile
GET    /api/v1/msme/dashboard-tabs                → getDashboardTabs

# Udyam
POST   /api/v1/msme/udyam                        → setUdyamProfile
GET    /api/v1/msme/udyam                         → getUdyamProfile
POST   /api/v1/msme/udyam/verify                  → verifyUdyamNumber (body: {udyamNumber})
POST   /api/v1/msme/udyam/sync                    → syncFromUdyamPortal

# Branches
GET    /api/v1/msme/branches                      → list (filter by branchType)
POST   /api/v1/msme/branches                      → create
PATCH  /api/v1/msme/branches/[id]                 → update
DELETE /api/v1/msme/branches/[id]                 → deactivate

# Categories
GET    /api/v1/msme/categories                    → getCategoryTree (query: ?includeInactive)
POST   /api/v1/msme/categories                    → createCategory
GET    /api/v1/msme/categories/[id]               → getCategoryDetail
PATCH  /api/v1/msme/categories/[id]               → updateCategory
DELETE /api/v1/msme/categories/[id]               → deleteCategory
GET    /api/v1/msme/categories/[id]/path          → getCategoryPath

# Products
GET    /api/v1/msme/products                      → list (filter: categoryId, search, brand, tags, page, pageSize, sortBy)
POST   /api/v1/msme/products                      → createProduct
GET    /api/v1/msme/products/[id]                  → getProductDetail
PATCH  /api/v1/msme/products/[id]                  → updateProduct
DELETE /api/v1/msme/products/[id]                  → deleteProduct
POST   /api/v1/msme/products/bulk-import          → bulkImportProducts (CSV body)
GET    /api/v1/msme/products/bulk-export          → bulkExportProducts (returns CSV)

# Product variants
GET    /api/v1/msme/products/[id]/variants        → list
POST   /api/v1/msme/products/[id]/variants        → createVariant
PATCH  /api/v1/msme/variants/[id]                  → updateVariant
DELETE /api/v1/msme/variants/[id]                  → deleteVariant

# Product images
GET    /api/v1/msme/products/[id]/images          → list
POST   /api/v1/msme/products/[id]/images          → addImage
PATCH  /api/v1/msme/images/[id]                    → updateImage
DELETE /api/v1/msme/images/[id]                    → deleteImage
POST   /api/v1/msme/products/[id]/images/[imageId]/set-primary → setPrimaryImage

# Services
GET    /api/v1/msme/services                      → list (filter: categoryId, pricingModel, search, page, pageSize)
POST   /api/v1/msme/services                      → createService
GET    /api/v1/msme/services/[id]                 → getServiceDetail
PATCH  /api/v1/msme/services/[id]                 → updateService
DELETE /api/v1/msme/services/[id]                 → deleteService

# Price lists
GET    /api/v1/msme/price-lists                   → list (filter: productId, serviceId, customerSegment, isActive)
POST   /api/v1/msme/price-lists                   → createPriceList
PATCH  /api/v1/msme/price-lists/[id]              → updatePriceList
DELETE /api/v1/msme/price-lists/[id]              → expirePriceList
POST   /api/v1/msme/price-lists/active-price      → getActivePriceFor (body: {productId|serviceId, customerSegment, qty})

# Catalog search
GET    /api/v1/msme/catalog/search               → searchCatalog (query: search, categoryId, priceMin, priceMax, tags, page, pageSize, sortBy)
GET    /api/v1/msme/catalog/suggestions           → searchSuggestions (query: q, limit)
GET    /api/v1/msme/catalog/facets                → getCategoryFacets (query: search?)

# TDS
GET    /api/v1/msme/tds/challans                  → list (filter: sectionCode, dateRange)
POST   /api/v1/msme/tds/challans                  → deductTds (body: {billId, sectionCode, deducteeContactId, amountPaid, tdsRatePct})
POST   /api/v1/msme/tds/returns/prepare          → prepareTdsReturn (body: {returnType, quarter, fy})
POST   /api/v1/msme/tds/returns/[id]/file         → fileTdsReturn
GET    /api/v1/msme/tds/form16a                   → generateForm16A (query: deducteeContactId, quarter, fy)
GET    /api/v1/msme/tds/section-rates             → getTdsSectionRates

# Samadhaan
GET    /api/v1/msme/samadhaan/delayed-payments    → checkDelayedPayments
GET    /api/v1/msme/samadhaan/delayed-receipts   → checkDelayedReceipts
POST   /api/v1/msme/samadhaan/form-msme1         → createFormMsme1 (body: {period, fy})
POST   /api/v1/msme/samadhaan/form-457           → createForm457 (body: {referenceInvoiceId})
POST   /api/v1/msme/samadhaan/section-43b-alert  → checkSection43BhAlert
POST   /api/v1/msme/samadhaan/[id]/file          → fileFiling

# Multi-branch consolidation
GET    /api/v1/msme/consolidation/pnl             → getConsolidatedPnl (query: startDate, endDate, branchIds)
GET    /api/v1/msme/consolidation/gstr            → getConsolidatedGstr (query: month, fy, branchIds)
GET    /api/v1/msme/consolidation/inventory       → getConsolidatedInventory (query: productId, branchIds)

# Owner dashboard
GET    /api/v1/msme/owner-dashboard               → getOwnerDashboard (query: date)
```

**Total Phase 1: ~35 API routes.**

### 1.5 Dashboard tab specs (under `src/app/(dashboard)/[tenant]/msme/`)

10 dashboard tabs (sub-tabs under the MSME main tab):

1. **Dashboard** — owner dashboard (today's sales / collections / expenses, pending approvals, debtor aging summary, top 5 SKUs today, low-stock alerts, festivals in next 30 days)
2. **Catalog** — categories tree (left) + products/services grid (right) with filters (category, search, price range, tags). Click product → edit drawer (general / pricing / inventory / variants / images / SEO tabs). Bulk import / export buttons.
3. **Price Lists** — list of price lists with create / edit / expire buttons. Filter by product / service / segment / active.
4. **Inventory** — reuses kirana-inventory tab + multi-branch stock view (branch selector dropdown).
5. **GST** — reuses kirana-gst-report tab + new TDS sub-tab (challans + returns + Form 16A + section rates config).
6. **Banking** — reuses kirana-bank tab.
7. **Samadhaan** — delayed payments + delayed receipts alerts + Form MSME-1 / Form 457 / Section 43B(h) alerts. PDF generation buttons.
8. **Reports** — reuses kirana-reports tab + multi-branch P&L + multi-branch GSTR consolidation sub-tabs.
9. **Branches** — list of branches with create / edit / deactivate. Per-branch inventory + P&L summary.
10. **ASSET Catalog Preview** — read-only view of how the catalog will appear on ASSET app (preview of categories + products + services). Link to "publish to ASSET" (Phase 3).

### 1.6 Testing requirements (`tests/phase1-msme-erp.test.ts`, ~400 LOC, ≥12 test cases)

```
1. Activity profile creation + auto-classification:
   - setActivityProfile with investment ₹50L + turnover ₹3cr → classification = "micro"
   - setActivityProfile with investment ₹3cr + turnover ₹15cr → classification = "small"
   - setActivityProfile with investment ₹25cr + turnover ₹100cr → classification = "medium"
   - getDashboardTabs for primaryActivityType="manufacturing" returns 11 tabs including "bom" + "work_orders"
   - getDashboardTabs for primaryActivityType="services" returns 11 tabs including "service_requests" + "timesheets"
   ✓

2. Udyam profile:
   - setUdyamProfile with valid UDYAM-MH-00-12345678 → creates profile
   - setUdyamProfile with invalid "XYZ-123" → throws "Invalid Udyam number format"
   - verifyUdyamNumber("UDYAM-MH-00-12345678") in dev mode returns verified=true
   ✓

3. Branch creation:
   - createBranch with branchCode="BR-001" + name="Pune Factory" → creates branch
   - createBranch with same branchCode again → throws "branchCode already exists"
   - createBranch with branchType="factory" → branchType set correctly
   - deactivateBranch on a branch with no open invoices → succeeds
   - deactivateBranch on a branch with open invoices → throws "Cannot deactivate a branch with open invoices"
   ✓

4. Category tree:
   - createCategory "Textile" (root, level 1) → ok
   - createCategory "Saree" with parentId=Textile → level=2
   - createCategory "Banarasi Silk" with parentId=Saree → level=3
   - getCategoryTree returns nested tree with children arrays
   - getCategoryPath for "Banarasi Silk" → ["Textile", "Saree", "Banarasi Silk"]
   - updateCategory to add defaultHsnCode="5405" + defaultGstRate=5 → ok
   - deleteCategory on "Banarasi Silk" (no products) → ok
   - deleteCategory on "Saree" (has subcategories) → throws "Cannot delete a category with subcategories"
   ✓

5. Product creation + inheritance:
   - createProduct "Banarasi Saree" with categoryId=Banarasi Silk + salePrice=5000 → HSN/GST inherited from category (5405 / 5%)
   - createProduct without slug → auto-generates slug from name ("banarasi-saree")
   - createProduct with same slug as existing → throws "Slug already exists"
   - getProductDetail returns product + variants + images + priceLists + category path
   ✓

6. Product variants:
   - createVariant "Red / Large" with attributesJson={"color":"red","size":"L"} + salePrice=5500 → ok
   - createVariant "Blue / Medium" with salePrice=5500 → ok
   - getVariants returns both, sorted by sortOrder
   - deleteVariant on a variant with stock > 0 → throws "Cannot delete a variant with stock"
   ✓

7. Product images:
   - addImage with isPrimary=true → demotes existing primary, sets new primary
   - addImage with isPrimary=false → ok, sortOrder=1
   - getImages returns sorted by sortOrder
   - setPrimaryImage demotes others + promotes the specified image
   ✓

8. Service catalog:
   - createService "Web Development" with pricingModel="per_project" + defaultPrice=50000 → ok
   - createService "Python Training" with pricingModel="per_day" + defaultPrice=2000 + slaResponseTimeMins=60 → ok
   - getServiceDetail returns service + priceLists
   - updateService to set isBookable=true → ok
   ✓

9. Price list:
   - createPriceList for product "Banarasi Saree" with customerSegment="wholesale" + discountType="percentage" + discountValue=10 + minOrderQty=10 → computedPrice = 5000 × 0.9 = 4500
   - createPriceList "Festival Special" with discountType="flat_amount" + discountValue=500 → computedPrice = 5000 - 500 = 4500
   - createPriceList "B2B Override" with discountType="override_price" + discountValue=4000 → computedPrice = 4000
   - getActivePriceFor(product, "wholesale", qty=15) returns 4500 (wholesale price list matches)
   - getActivePriceFor(product, "wholesale", qty=5) returns 5000 (wholesale price list doesn't match because qty < minOrderQty, falls back to salePrice)
   - expirePriceList sets effectiveUntil=now
   ✓

10. Catalog search:
   - searchCatalog with search="saree" → returns all saree products + services (if any match)
   - searchCatalog with categoryId=Banarasi Silk → returns only products in that category
   - searchCatalog with priceMin=4000 + priceMax=6000 → returns products in that price range
   - searchCatalog with tags=["silk"] → returns products tagged "silk"
   - searchSuggestions("ban") → returns products starting with "ban"
   ✓

11. TDS deduction:
   - Create Bill with supplierPayment=100000, sectionCode="194C" (1% TDS for contract)
   - deductTds → tdsAmount = 1000, creates MsmeTdsChallan, links to Bill
   - prepareTdsReturn for returnType="26Q" quarter=1 fy="2025-26" → aggregates challans in Q1 → MsmeTdsReturn draft
   - fileTdsReturn → status="filed", ackNumber generated
   ✓

12. MSME Samadhaan:
   - Create UniversalInvoice for a customer with dueAt = 60 days ago + paymentStatus="unpaid" → checkDelayedReceipts returns this invoice with delayDays=60 + compoundInterest computed at 3x bank rate
   - createForm457 with this invoice → MsmeSamadhaanFiling created with totalClaim = invoiceAmount + interestAmount
   - Create Bill from a Micro/Small supplier with paymentDueDate = 60 days ago + paymentStatus="unpaid" → checkDelayedPayments returns this bill
   - createFormMsme1 for period="apr-sep" → aggregates all delayed supplier payments in Apr-Sep
   - checkSection43BhAlert returns the alert "You will lose deduction u/s 43B(h) for invoice X"
   ✓

13. Multi-branch consolidation:
   - Create 2 branches with separate stock movements + invoices
   - getConsolidatedPnl returns revenue + cost aggregated across both branches
   - getConsolidatedInventory returns total stock across both branches
   ✓

14. Owner dashboard:
   - Create today's sales + collections + expenses
   - getOwnerDashboard returns today's figures + debtor aging summary + top 5 SKUs today + low-stock alerts
   ✓
```

### 1.7 Acceptance criteria

- [ ] Activity profile + auto-classification works for all 3 sizes (micro/small/medium)
- [ ] Udyam profile validation + mock verify works
- [ ] Branch CRUD with refuse-on-active-invoices
- [ ] Category tree 4 levels deep with inheritance + refuse-on-subcategories
- [ ] Product CRUD with category inheritance + slug uniqueness
- [ ] Variant CRUD with refuse-on-stock
- [ ] Multi-image with isPrimary demotion
- [ ] Service catalog with all 6 pricing models (fixed/hourly/per_day/per_session/per_project/retainer_monthly)
- [ ] Price list with all 3 discount types + minOrderQty + active-price lookup
- [ ] Catalog search across products + services with facets
- [ ] TDS deduction + challan + return + Form 16A
- [ ] MSME Samadhaan Form MSME-1 + Form 457 + Section 43B(h) alerts
- [ ] Multi-branch P&L + GST + inventory consolidation
- [ ] Owner dashboard with all metrics
- [ ] 12+ test cases pass
- [ ] Lint clean
- [ ] Dev server healthy
- [ ] All 35+ API routes return correct status codes

### 1.8 Estimated LOC for Phase 1: ~5,000

- Schema additions: ~400
- 14 lib files: ~2,300
- 35+ API routes: ~1,200
- 10 dashboard tabs: ~900
- Test file: ~400

---

## PHASE 2 — Manufacturing + Service Operations + Payroll + AI (4-6 weeks, ~5,500 LOC)

**Goal:** Add payroll (PF/ESI/TDS/PT/Form 16), BOM + work orders + shop floor + job work (for Manufacturer Manoj), service requests + timesheets + projects + milestones + service delivery (for Service-provider Sunita), CRM with debtor aging + dunning letters, AI invoice OCR, WhatsApp accounting commands, AI vendor negotiation. Builds on Phase 1's catalog + branches + accounting + GST.

### 2.1 Prisma models (append at end of schema.prisma)

```prisma
// ─── MSME Phase 2: Payroll + Manufacturing + Service Operations + AI logs ────

// Payroll (existing v1 schema — kept as-is)
// MsmePayrollRun, MsmePayslip, MsmePfEsiReturn — same as v1 prompt.
// (see worklog lines 14794-14871 for the exact field definitions)

// BOM + Work Orders + Shop Floor + Job Work (existing v1 schema — kept as-is)
// MsmeBom, MsmeWorkOrder, MsmeShopFloorEntry, MsmeJobWorkOrder, MsmeJobWorkReturn — same as v1 prompt.
// (see worklog lines 14873-14983 for the exact field definitions)

// AI logs (existing v1 schema — kept as-is)
// MsmeAiInvoiceOcr, MsmeAiWaCommand — same as v1 prompt.
// (see worklog lines 14985-15027 for the exact field definitions)

// ─── NEW: Service Operations (Service-provider Sunita) ───────────────────────

model MsmeServiceRequest {
  id                  String   @id @default(cuid())
  tenantId            String
  serviceRequestId    String   // SR-00001 (sequential per tenant)
  serviceId           String?  // FK to MsmeService (optional — could be ad-hoc)
  // Customer
  contactId           String?  // FK to Contact
  customerName        String
  customerPhone       String?
  customerEmail       String?
  // Request details
  title               String
  description         String?
  priority            String   @default("medium") // low|medium|high|urgent
  status              String   @default("open") // open|assigned|in_progress|on_hold|resolved|closed|cancelled|reopened
  // Assignment
  assignedToContactId String? // FK to Contact (employee handling the request)
  assignedAt         DateTime?
  // SLA
  slaResponseDueAt    DateTime?
  slaResolutionDueAt  DateTime?
  slaResponseBreached Boolean  @default(false)
  slaResolutionBreached Boolean @default(false)
  // Booking channel
  bookingChannel      String   @default("manual") // whatsapp|instagram|website|asset|manual
  bookingChannelId    String?
  // Linked project (optional)
  projectId           String?
  // Resolution
  resolutionNotes     String?
  resolvedAt          DateTime?
  closedAt            DateTime?
  // Customer feedback (after resolution)
  customerRating      Int?  // 1-5
  customerFeedback    String?
  // Audit
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  tenant              Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  service             MsmeService? @relation(fields: [serviceId], references: [id], onDelete: SetNull)
  timesheets          MsmeTimesheet[]
  deliveries          MsmeServiceDelivery[]
  @@unique([tenantId, serviceRequestId])
  @@index([tenantId, status])
  @@index([tenantId, priority])
  @@index([assignedToContactId, status])
  @@index([contactId])
  @@index([projectId])
}

model MsmeTimesheet {
  id                  String   @id @default(cuid())
  tenantId            String
  serviceRequestId    String?  // optional — could be standalone internal work
  projectId           String?  // optional — could be project-internal
  employeeContactId   String   // FK to Contact (the employee logging time)
  employeeName        String   // denormalized snapshot
  date                DateTime
  startTime           DateTime
  endTime             DateTime?
  durationMinutes     Int      // auto-computed from start-end if end set, else manual
  activityDescription String?
  billable            Boolean  @default(true)
  billingRatePerHour  Float?   // override service's defaultPrice; null = use service default
  billed              Boolean  @default(false)
  invoiceId           String?  // FK to UniversalInvoice (once billed)
  // Audit
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  tenant              Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  serviceRequest      MsmeServiceRequest? @relation(fields: [serviceRequestId], references: [id], onDelete: SetNull)
  project             MsmeProject? @relation(fields: [projectId], references: [id], onDelete: SetNull)
  @@index([tenantId, employeeContactId, date])
  @@index([serviceRequestId])
  @@index([projectId])
  @@index([billable, billed])
}

model MsmeProject {
  id                  String   @id @default(cuid())
  tenantId            String
  projectNumber       String   // PRJ-00001 (sequential per tenant)
  serviceId           String?  // FK to MsmeService (the project-based service)
  contactId           String?  // customer
  customerName        String
  title               String
  scopeDescription    String?
  totalContractValue  Float    @default(0)
  advanceReceived     Float    @default(0)
  startDate           DateTime
  dueDate             DateTime?
  actualCloseDate     DateTime?
  status              String   @default("planned") // planned|in_progress|on_hold|completed|cancelled
  projectManagerId    String?  // FK to Contact (employee owning the project)
  // Budget tracking
  budgetConsumed      Float    @default(0)  // sum of billable timesheets × rate + linked expenses
  budgetRemaining     Float    @default(0)  // totalContractValue - budgetConsumed
  budgetAlertThresholdPct Float @default(80) // alert when consumed >= 80%
  budgetAlertSentAt   DateTime?
  // Audit
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  tenant              Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  service             MsmeService? @relation(fields: [serviceId], references: [id], onDelete: SetNull)
  milestones          MsmeProjectMilestone[]
  timesheets          MsmeTimesheet[]
  @@unique([tenantId, projectNumber])
  @@index([tenantId, status])
  @@index([contactId])
  @@index([projectManagerId])
}

model MsmeProjectMilestone {
  id                  String   @id @default(cuid())
  tenantId            String
  projectId           String
  milestoneNumber     Int      // 1, 2, 3, ...
  name                String   // "Requirements Sign-off", "Alpha Release", "Final Delivery"
  description         String?
  dueDate             DateTime?
  completedAt         DateTime?
  paymentPct          Float    @default(0)  // % of totalContractValue
  paymentAmount       Float    @default(0)  // computed = totalContractValue × paymentPct / 100
  status              String   @default("pending") // pending|completed|skipped
  invoiceId           String?  // FK to UniversalInvoice (auto-generated on completion)
  // Audit
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  project             MsmeProject @relation(fields: [projectId], references: [id], onDelete: Cascade)
  tenant              Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, projectId])
  @@index([status])
}

model MsmeServiceDelivery {
  id                  String   @id @default(cuid())
  tenantId            String
  serviceRequestId    String
  deliveredByContactId String? // FK to Contact (employee who delivered)
  deliveredByName    String   // denormalized snapshot
  deliveredAt        DateTime
  location            String?
  locationLat         Float?
  locationLng         Float?
  deliveryNotes       String?
  customerSignatureBase64 String?  // signature image
  photosJson          String?  // JSON array of image URLs (before/after)
  status              String   @default("delivered") // delivered|cancelled|rescheduled
  invoiceId           String?  // FK to UniversalInvoice (auto-generated)
  // Audit
  createdAt           DateTime @default(now())
  tenant              Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  serviceRequest      MsmeServiceRequest @relation(fields: [serviceRequestId], references: [id], onDelete: Cascade)
  @@index([tenantId, deliveredAt])
  @@index([serviceRequestId])
  @@index([status])
}

// ─── AI CRM (debtor aging + dunning + LTV) ────────────────────────────────────

model MsmeCustomerLtv {
  id              String   @id @default(cuid())
  tenantId        String
  contactId       String   @unique  // one row per customer
  totalRevenue    Float    @default(0)
  totalOrders     Int      @default(0)
  avgOrderValue   Float    @default(0)
  firstOrderDate  DateTime?
  lastOrderDate   DateTime?
  recencyDays     Int?     // days since last order
  frequencyPerMonth Float? // avg orders per month
  monetaryTotal   Float    @default(0)  // same as totalRevenue
  rfmScore       Int?     // 1-100 (computed from R+F+M)
  ltvTier        String   @default("regular") // vip|regular|occasional|at_risk
  lastComputedAt  DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, ltvTier])
  @@index([rfmScore])
}

model MsmeDunningLetter {
  id              String   @id @default(cuid())
  tenantId        String
  customerContactId String
  invoiceId       String?  // FK to UniversalInvoice
  level           Int      // 1|2|3|4|5
  levelName       String   // gentle|firm|final_notice|samadhaan_ref|legal_notice
  sentAt          DateTime @default(now())
  channel         String   // whatsapp|email|post
  messageId       String?  // WhatsApp message ID / email ID
  pdfUrl          String?
  status          String   @default("sent") // sent|failed|delivered|read
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, customerContactId])
  @@index([level])
  @@index([sentAt])
}

// ─── AI features (existing v1 + new) ─────────────────────────────────────────

// MsmeAiReminderLog — escalation log for payment reminders (Phase 3, but mentioned here for schema continuity)
model MsmeAiReminderLog {
  id              String   @id @default(cuid())
  tenantId        String
  customerContactId String
  invoiceId       String?  // FK to UniversalInvoice
  level           Int      // 1-5
  levelName       String   // gentle|firm|final_notice|samadhaan_ref|legal_notice
  scheduledAt     DateTime
  sentAt          DateTime?
  channel         String   // whatsapp|email|sms
  messageId       String?
  status          String   @default("pending") // pending|sent|failed|delivered|read
  errorMessage    String?
  payloadJson     String?  // message body + variables
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, customerContactId])
  @@index([status, scheduledAt])
  @@index([level])
}

// MsmeVendorNegotiationHint — per-product per-supplier AI hint (Phase 3, but mentioned here for schema continuity)
model MsmeVendorNegotiationHint {
  id              String   @id @default(cuid())
  tenantId        String
  productId       String?  // FK to InventoryItem (the product being purchased)
  supplierId      String?  // FK to Supplier (the cheapest source)
  lastPrice       Float?
  avgPrice        Float?
  minPrice        Float?
  maxPrice        Float?
  savingsVsAvgPct Float?
  hint            String   // LLM-generated Hindi/English hint
  createdAt       DateTime @default(now())
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, productId])
  @@index([savingsVsAvgPct])
}
```

### 2.2 Lib file specs (under `src/lib/msme-erp/`)

**2.2.1 `payroll-service.ts` (~350 LOC)** — Same as v1 prompt. Monthly payroll run + payslip + PF/ESI/TDS/PT/Form 16 + statutory returns. (See worklog lines 15032-15041 for full spec.)

**2.2.2 `bom-service.ts` (~200 LOC)** — Same as v1 prompt. BOM + work orders + shop floor + cost variance. (See worklog lines 15043-15050.)

**2.2.3 `job-work-service.ts` (~250 LOC)** — Same as v1 prompt. Job work orders + 57F4 challan + material issue/receive + completion. (See worklog lines 15052-15059.)

**2.2.4 `crm-msme-service.ts` (~220 LOC)** — Same as v1 prompt + new LTV scoring. Debtor aging + creditor aging + dunning letters + top debtors/creditors + customer outstanding summary. PLUS:
- `computeCustomerLtv(tenantId, contactId)` → computes RFM + LTV tier. Upserts `MsmeCustomerLtv`.
- `getCustomerLtv(tenantId, contactId)` → `MsmeCustomerLtv`
- `getAllLtv(tenantId, tier?)` → list of all customers by LTV tier
- `getVipCustomers(tenantId, limit = 10)` → top 10 by RFM
- `getAtRiskCustomers(tenantId, daysSinceLastOrder = 180)` → customers who haven't ordered in X days

**2.2.5 `vendor-negotiation-service.ts` (~180 LOC)** — Same as v1 prompt. AI vendor price comparison + LLM negotiation hints. (See worklog lines 15070-15074.)

**2.2.6 `invoice-ocr-service.ts` (~280 LOC)** — Same as v1 prompt. Z.AI VLM extracts GSTIN/HSN/CGST/SGST/IGST from bill photo. (See worklog lines 15076-15082.)

**2.2.7 `whatsapp-accounting-service.ts` (~320 LOC)** — Same as v1 prompt. Z.AI LLM parses Hindi/English accounting commands. (See worklog lines 15084-15095.)

**2.2.8 NEW `service-request-service.ts` (~280 LOC)** — Service-provider workflow.
- `createServiceRequest(tenantId, input: { serviceId?, contactId?, customerName, customerPhone?, customerEmail?, title, description?, priority, assignedToContactId?, bookingChannel?, bookingChannelId?, projectId? })` → `MsmeServiceRequest`. Auto-generates `serviceRequestId` (SR-00001 sequential per tenant). If `serviceId` provided, computes `slaResponseDueAt = now + service.slaResponseTimeMins` + `slaResolutionDueAt = now + service.slaResolutionTimeMins`. If `assignedToContactId` provided, sets `status="assigned"` + `assignedAt=now`. Returns the SR.
- `getServiceRequests(tenantId, filter: { status?, priority?, assignedToContactId?, contactId?, projectId?, dateRange? })` → list
- `assignServiceRequest(tenantId, srId, assignedToContactId)` → sets assignedTo + status="assigned" + assignedAt=now
- `startServiceRequest(tenantId, srId)` → status="in_progress"
- `resolveServiceRequest(tenantId, srId, resolutionNotes)` → status="resolved" + resolvedAt=now. Checks SLA breach.
- `closeServiceRequest(tenantId, srId, customerRating?, customerFeedback?)` → status="closed" + closedAt=now + feedback.
- `reopenServiceRequest(tenantId, srId, reason)` → status="reopened"
- `holdServiceRequest(tenantId, srId, reason)` → status="on_hold"
- `cancelServiceRequest(tenantId, srId, reason)` → status="cancelled"
- `checkSlaBreaches(tenantId)` → cron — for all open SRs with SLA due dates in past, set `slaResponseBreached`/`slaResolutionBreached` + alert the assigned employee + the PM (via WhatsApp).
- `getSlaBreachedRequests(tenantId)` → list of SRs with `slaResponseBreached || slaResolutionBreached`

**2.2.9 NEW `timesheet-service.ts` (~220 LOC)** — Time tracking + auto-billing.
- `logTime(tenantId, input: { serviceRequestId?, projectId?, employeeContactId, employeeName, date, startTime, endTime?, durationMinutes?, activityDescription?, billable?, billingRatePerHour? })` → `MsmeTimesheet`. If `endTime` provided, `durationMinutes` is auto-computed. If `billable=true` and `serviceRequestId` set, looks up the service's `defaultPrice` (for `pricingModel="hourly"`) and sets `billingRatePerHour` if not provided.
- `getTimesheets(tenantId, filter: { serviceRequestId?, projectId?, employeeContactId?, dateRange?, billable?, billed? })` → list
- `updateTimesheet(tenantId, timesheetId, patch)` → updates allowed fields
- `deleteTimesheet(tenantId, timesheetId)` → hard delete (only if `billed=false`)
- `billTimesheets(tenantId, input: { timesheetIds[], customerId, paymentMethod? })` → for each billable unbilled timesheet, computes `totalAmount = sum(durationMinutes / 60 × billingRatePerHour)`. Creates `UniversalInvoice` (kind="invoice") with one line per timesheet (description = activityDescription + duration). Marks each timesheet `billed=true` + `invoiceId`. Returns the invoice.
- `getProjectBudgetConsumed(tenantId, projectId)` → sum of all billable timesheets on this project × rate + linked expenses. Returns `{ consumed, remaining, pctConsumed, alertThreshold, alertTriggered }`.
- `getEmployeeUtilization(tenantId, employeeContactId, dateRange)` → for each day in range, total billable hours / total logged hours. Returns `{ date, billableHours, totalHours, utilizationPct }[]`.

**2.2.10 NEW `project-service.ts` (~280 LOC)** — Project-based billing.
- `createProject(tenantId, input: { serviceId?, contactId?, customerName, title, scopeDescription?, totalContractValue, advanceReceived?, startDate, dueDate?, projectManagerId?, milestones[]? })` → `MsmeProject`. Auto-generates `projectNumber` (PRJ-00001 sequential). If `milestones[]` provided, creates them with `paymentAmount = totalContractValue × paymentPct / 100`. Computes `budgetRemaining = totalContractValue - advanceReceived`. Returns the project.
- `getProjects(tenantId, filter: { status?, contactId?, projectManagerId?, dateRange? })` → list
- `getProjectDetail(tenantId, projectId)` → project + milestones + timesheets + linked invoices
- `updateProject(tenantId, projectId, patch)` → updates allowed fields. If `totalContractValue` changes, re-computes milestone paymentAmounts + budgetRemaining.
- `addMilestone(tenantId, projectId, input: { name, description?, dueDate?, paymentPct })` → `MsmeProjectMilestone`. Auto-increments `milestoneNumber`. Computes `paymentAmount`.
- `completeMilestone(tenantId, milestoneId)` → sets status="completed" + completedAt=now. Auto-creates `UniversalInvoice` (kind="invoice") for the milestone `paymentAmount`. Sets `invoiceId` on the milestone. Returns the invoice.
- `closeProject(tenantId, projectId)` → status="completed" + actualCloseDate=now. Refuses if any milestone is still "pending" (return 422 with "Cannot close a project with pending milestones").
- `checkBudgetAlerts(tenantId)` → cron — for all in_progress projects, compute `pctConsumed`. If `pctConsumed >= alertThresholdPct` AND `budgetAlertSentAt` is null → alert the PM (WhatsApp + dashboard) + set `budgetAlertSentAt=now`.

**2.2.11 NEW `service-delivery-service.ts` (~180 LOC)** — Service delivery + customer signature.
- `recordDelivery(tenantId, input: { serviceRequestId, deliveredByContactId, deliveredByName, deliveredAt, location?, locationLat?, locationLng?, deliveryNotes?, customerSignatureBase64?, photosJson? })` → `MsmeServiceDelivery`. Auto-creates `UniversalInvoice` (kind="invoice") for the service's `defaultPrice` (for `pricingModel="fixed"` / `per_session`). Sets `invoiceId`. Returns the delivery + invoice.
- `getDeliveries(tenantId, filter: { serviceRequestId?, deliveredByContactId?, dateRange? })` → list
- `cancelDelivery(tenantId, deliveryId, reason)` → status="cancelled". Refunds if invoice was paid.
- `rescheduleDelivery(tenantId, deliveryId, newDate)` → status="rescheduled" + creates a new `MsmeServiceDelivery` with the new date.

### 2.3 API route specs (under `src/app/api/v1/msme/`)

```
# Payroll (existing v1)
GET    /api/v1/msme/payroll/runs                    → list (filter: month, fy, branchId, status)
POST   /api/v1/msme/payroll/runs                    → runPayroll
GET    /api/v1/msme/payroll/runs/[id]               → detail (with payslips)
POST   /api/v1/msme/payroll/runs/[id]/mark-paid     → markPayrollPaid
GET    /api/v1/msme/payroll/payslips/[id]           → getPayslip
GET    /api/v1/msme/payroll/payslips/[id]/pdf       → generateSalarySlip PDF
GET    /api/v1/msme/payroll/form16                  → generateForm16 (query: employeeContactId, fy)
POST   /api/v1/msme/payroll/pf-esi-returns/prepare   → preparePfEsiReturn
POST   /api/v1/msme/payroll/pf-esi-returns/[id]/file → filePfEsiReturn
GET    /api/v1/msme/payroll/tds-24q                 → getTds24Q (query: quarter, fy)

# BOM (existing v1)
GET    /api/v1/msme/boms                            → list (filter: productId)
POST   /api/v1/msme/boms                            → createBom
GET    /api/v1/msme/boms/[id]                       → detail
PATCH  /api/v1/msme/boms/[id]                       → updateBom

# Work orders (existing v1)
GET    /api/v1/msme/work-orders                     → list (filter: status, bomId, branchId)
POST   /api/v1/msme/work-orders                     → createWorkOrder
GET    /api/v1/msme/work-orders/[id]                → detail (with shop floor entries)
POST   /api/v1/msme/work-orders/[id]/close          → closeWorkOrder
GET    /api/v1/msme/work-orders/[id]/cost-variance   → getWorkOrderCostVariance
POST   /api/v1/msme/work-orders/[id]/shop-floor     → logShopFloorEntry

# Job work (existing v1)
GET    /api/v1/msme/job-work-orders                  → list (filter: status, supplierId)
POST   /api/v1/msme/job-work-orders                 → createJobWorkOrder
GET    /api/v1/msme/job-work-orders/[id]            → detail
POST   /api/v1/msme/job-work-orders/[id]/57f4-challan → issueChallan57F4 (returns PDF)
POST   /api/v1/msme/job-work-orders/[id]/receive    → receiveMaterial
POST   /api/v1/msme/job-work-orders/[id]/complete   → completeJobWorkOrder
POST   /api/v1/msme/job-work-returns                → createJobWorkReturn
GET    /api/v1/msme/job-work-outstanding            → getOutstandingJobWork

# Service requests (NEW)
GET    /api/v1/msme/service-requests                → list (filter: status, priority, assignedTo, customer, project)
POST   /api/v1/msme/service-requests                → createServiceRequest
GET    /api/v1/msme/service-requests/[id]           → detail (with timesheets + deliveries)
PATCH  /api/v1/msme/service-requests/[id]           → update (priority, description, assignedTo)
POST   /api/v1/msme/service-requests/[id]/assign    → assignServiceRequest (body: assignedToContactId)
POST   /api/v1/msme/service-requests/[id]/start     → startServiceRequest
POST   /api/v1/msme/service-requests/[id]/resolve   → resolveServiceRequest (body: resolutionNotes)
POST   /api/v1/msme/service-requests/[id]/close    → closeServiceRequest (body: customerRating, customerFeedback)
POST   /api/v1/msme/service-requests/[id]/reopen   → reopenServiceRequest (body: reason)
POST   /api/v1/msme/service-requests/[id]/hold     → holdServiceRequest (body: reason)
POST   /api/v1/msme/service-requests/[id]/cancel   → cancelServiceRequest (body: reason)
GET    /api/v1/msme/service-requests/sla-breached  → getSlaBreachedRequests

# Timesheets (NEW)
GET    /api/v1/msme/timesheets                       → list (filter: srId, projectId, employee, dateRange, billable, billed)
POST   /api/v1/msme/timesheets                       → logTime
PATCH  /api/v1/msme/timesheets/[id]                  → updateTimesheet
DELETE /api/v1/msme/timesheets/[id]                  → deleteTimesheet
POST   /api/v1/msme/timesheets/bill                  → billTimesheets (body: {timesheetIds[], customerId, paymentMethod?})
GET    /api/v1/msme/timesheets/employee-utilization  → getEmployeeUtilization (query: employeeContactId, startDate, endDate)

# Projects (NEW)
GET    /api/v1/msme/projects                         → list (filter: status, customer, projectManager, dateRange)
POST   /api/v1/msme/projects                         → createProject (with milestones array)
GET    /api/v1/msme/projects/[id]                    → detail (with milestones + timesheets + linked invoices)
PATCH  /api/v1/msme/projects/[id]                    → updateProject
POST   /api/v1/msme/projects/[id]/milestones         → addMilestone
POST   /api/v1/msme/milestones/[id]/complete         → completeMilestone (auto-creates invoice)
POST   /api/v1/msme/projects/[id]/close             → closeProject
GET    /api/v1/msme/projects/[id]/budget            → getProjectBudgetConsumed

# Service delivery (NEW)
GET    /api/v1/msme/service-deliveries               → list (filter: srId, deliveredBy, dateRange)
POST   /api/v1/msme/service-deliveries               → recordDelivery (auto-creates invoice for fixed/per_session)
POST   /api/v1/msme/service-deliveries/[id]/cancel   → cancelDelivery
POST   /api/v1/msme/service-deliveries/[id]/reschedule → rescheduleDelivery (body: newDate)

# CRM (existing v1 + new LTV)
GET    /api/v1/msme/crm/debtor-aging                 → getDebtorAging (query: asOfDate)
GET    /api/v1/msme/crm/creditor-aging              → getCreditorAging
POST   /api/v1/msme/crm/dunning-letter              → generateDunningLetter (body: customerContactId, level)
GET    /api/v1/msme/crm/top-debtors                 → getTopDebtors
GET    /api/v1/msme/crm/top-creditors               → getTopCreditors
GET    /api/v1/msme/crm/customer-outstanding/:contactId → getCustomerOutstandingSummary
GET    /api/v1/msme/crm/ltv                          → getAllLtv (filter: tier)
GET    /api/v1/msme/crm/ltv/:contactId              → getCustomerLtv
POST   /api/v1/msme/crm/ltv/recompute               → recomputeLtv for all customers (cron)
GET    /api/v1/msme/crm/vip-customers               → getVipCustomers
GET    /api/v1/msme/crm/at-risk-customers           → getAtRiskCustomers

# AI vendor negotiation (existing v1)
GET    /api/v1/msme/vendor-negotiation/compare/:productId → compareSupplierPrices
GET    /api/v1/msme/vendor-negotiation/cheapest/:productId → suggestCheapestSource
GET    /api/v1/msme/vendor-negotiation/hint/:productId → negotiateHint (LLM)
GET    /api/v1/msme/vendor-negotiation/bulk-suggest → getBulkSuggestCheapestSources

# AI invoice OCR (existing v1)
POST   /api/v1/msme/invoice-ocr/extract              → extractFromImage
POST   /api/v1/msme/invoice-ocr/[id]/approve        → approveOcr
POST   /api/v1/msme/invoice-ocr/[id]/reject         → rejectOcr
GET    /api/v1/msme/invoice-ocr/pending             → getPendingOcr
GET    /api/v1/msme/invoice-ocr/history             → getOcrHistory
POST   /api/v1/msme/invoice-ocr/bulk-extract        → bulkExtractFromZip

# WhatsApp accounting (existing v1)
POST   /api/v1/msme/whatsapp-accounting/parse       → parseCommand (LLM)
POST   /api/v1/msme/whatsapp-accounting/execute/:commandId → execute parsed command
GET    /api/v1/msme/whatsapp-accounting/history     → list parsed commands
```

**Total Phase 2: ~45 API routes.**

### 2.4 Dashboard tab additions (under `src/app/(dashboard)/[tenant]/msme/`)

New dashboard tabs (added based on `primaryActivityType`):

For Manufacturing MSMEs:
11. **BOM + Work Orders** — BOM list (with create/edit) + work order list (with create/close/shop-floor entries) + cost variance per WO.
12. **Shop Floor** — live view of in-progress WOs + recent shop-floor entries + wastage > 5% alerts.
13. **Job Work** — outstanding JWOs (material issued not received) + 57F4 challan PDF generation + receive material flow.
14. **Payroll** — payroll runs list + create + payslips + Form 16 + PF/ESI returns + 24Q TDS.

For Service Provider MSMEs:
11. **Service Requests** — kanban board (Open / Assigned / In Progress / On Hold / Resolved / Closed) + SLA breached highlighted in red + assign / start / resolve / close buttons.
12. **Timesheets** — weekly grid (employees × days) + billable vs non-billable toggle + bulk bill timesheets button.
13. **Projects** — project list (with milestones progress bar) + budget consumed % + alerts.
14. **Service Delivery** — list of deliveries + customer signature preview + photos before/after.
15. **Payroll** — same as Manufacturing.

For all MSMEs:
15. **CRM** — debtor aging buckets + top debtors list + dunning letter generator + LTV tiers + VIP/at-risk customers.
16. **AI Tools** — invoice OCR upload + pending review + WhatsApp command log + vendor negotiation hints.

### 2.5 Testing requirements (`tests/phase2-msme-growth.test.ts`, ~500 LOC, ≥14 test cases)

```
1. Payroll run + payslip:
   - Create 3 employees (Contact) with different salary structures
   - runPayroll for month=10 fy="2025-26" with 3 employees → MsmePayrollRun created + 3 MsmePayslip rows
   - Verify PF deducted = 12% of (basic + DA) for each employee (if pfApplicable=true)
   - Verify ESI deducted = 0.75% of gross for each employee (if esiApplicable=true AND gross <= 21000)
   - Verify Professional Tax deducted per state slab
   - Verify TDS deducted u/s 192 (standard deduction 50K + slab rates)
   - markPayrollPaid → CashbankTransaction created for netPayable to each employee's bank account
   ✓

2. Form 16 generation:
   - generateForm16 for an employee across the full FY → PDF URL with Part A + Part B
   ✓

3. PF/ESI return preparation:
   - preparePfEsiReturn for formType="ECR" month=10 fy="2025-26" → aggregates all payslips in Oct → MsmePfEsiReturn draft
   - filePfEsiReturn → status="filed", ackNumber generated
   ✓

4. BOM creation + cost:
   - Create product "Widget A" + 3 component products (Bolt, Nut, Plate)
   - createBom with components [{Bolt: 4, unitCost=5}, {Nut: 4, unitCost=2}, {Plate: 1, unitCost=50}], labourCost=20, overheadCost=10
   - Verify standardCost = (4×5 + 4×2 + 1×50) + 20 + 10 = 108
   - updateBom to change Plate unitCost to 60 → revision auto-increments to 2, standardCost recomputed = 118
   ✓

5. Work order + shop floor + close:
   - createWorkOrder for BOM above with plannedQty=100 → MsmeWorkOrder
   - logShopFloorEntry operation="cut" qtyIn=100 qtyOut=95 qtyWastage=5 → completedQty updated to 95, rejectedQty=5
   - logShopFloorEntry operation="assemble" qtyIn=95 qtyOut=92 qtyWastage=3 → completedQty=92, rejectedQty=8
   - closeWorkOrder → status="completed". StockMovement IN for Widget A (qty=92) + StockMovement OUT for components (qty = plannedQty × BOM.components.qty per unit)
   - getWorkOrderCostVariance → standardCost=108×100=10800, actualCost = material consumed × actual unitCost + labour hours × rate
   ✓

6. Job work order + 57F4 challan:
   - Create Supplier "Sub-contractor ABC" with Udyam number
   - createJobWorkOrder with materialIssued=[{Steel Rods: 100 kg, valuation=5000}], jobCharges=2000, wastageAllowed=2%
   - Verify StockMovement OUT for Steel Rods (100 kg, reason="job_work_issue")
   - issueChallan57F4 → PDF URL generated
   - receiveMaterial with materialReceived=[{Steel Rods: 98 kg, condition="good"}], actualWastage=2% → wastage within allowed → no deduction
   - completeJobWorkOrder with finalJobCharges=2000, gstRate=18% → gstOnJobCharges=360, UniversalInvoice (kind="purchase_bill") created for 2360
   ✓

7. Service request lifecycle:
   - createServiceRequest for "Web Development" service, priority="high", assignedTo employee1 → status="assigned"
   - startServiceRequest → status="in_progress"
   - resolveServiceRequest with resolutionNotes → status="resolved"
   - closeServiceRequest with customerRating=5, customerFeedback="Excellent" → status="closed"
   ✓

8. SLA breach detection:
   - Create service with slaResponseTimeMins=60 + slaResolutionTimeMins=1440
   - createServiceRequest for this service → slaResponseDueAt = now+60min, slaResolutionDueAt = now+1440min
   - Manually set slaResponseDueAt = 2h ago → checkSlaBreaches → slaResponseBreached=true, alert sent to assigned employee
   ✓

9. Timesheet + auto-billing:
   - Create billable timesheet for 4 hours on a serviceRequest with billingRatePerHour=1500
   - Create another billable timesheet for 3 hours on the same SR
   - billTimesheets for these 2 → UniversalInvoice created with 2 line items (4×1500=6000 + 3×1500=4500 = total 10500)
   - Timesheets marked billed=true + invoiceId set
   ✓

10. Project + milestones + auto-invoice:
    - createProject with totalContractValue=200000, advanceReceived=100000, milestones=[{name:"Kickoff", paymentPct:25}, {name:"Alpha", paymentPct:25}, {name:"Final", paymentPct:50}]
    - Verify 3 milestones created with paymentAmount = 50000, 50000, 100000
    - Verify budgetRemaining = 200000 - 100000 = 100000
    - completeMilestone for "Kickoff" → UniversalInvoice created for 50000, milestone.invoiceId set
    - Log billable timesheets against the project totaling 40000 (40% of remaining 100000)
    - getProjectBudgetConsumed → consumed=40000, pctConsumed=40%
    - Log more timesheets totaling 85000 → pctConsumed=85% ≥ 80% threshold → checkBudgetAlerts sends alert to PM
    ✓

11. Service delivery:
    - recordDelivery for a "Repair Service" with customerSignatureBase64 + photosJson=[before.jpg, after.jpg]
    - For pricingModel="fixed" + defaultPrice=5000 → UniversalInvoice created for 5000, delivery.invoiceId set
    ✓

12. CRM debtor aging + dunning:
    - Create 3 invoices for a customer with different dueAt dates (10 days ago, 40 days ago, 100 days ago) — all unpaid
    - getDebtorAging as of today → customer shows in 0-30 (1 invoice), 31-60 (1), >90 (1) buckets
    - generateDunningLetter level=3 (final notice) → MsmeDunningLetter created with PDF URL
    ✓

13. Customer LTV:
    - Create a customer with 12 invoices in last 12 months totaling 240000
    - computeCustomerLtv → totalRevenue=240000, totalOrders=12, avgOrderValue=20000, recencyDays, frequencyPerMonth=1
    - For top 10% by RFM → ltvTier="vip"
    - For a customer with no orders in 200 days → ltvTier="at_risk"
    ✓

14. AI invoice OCR:
    - Mock VLM response with GSTIN="27AAACR5055K1Z5", invoiceNo="INV-001", grandTotal=11800, hsnSummary=[{hsn:"8517", taxable:10000, cgst:900, sgst:900}]
    - extractFromImage → MsmeAiInvoiceOcr created with status="pending_review"
    - approveOcr → Bill created with extracted fields, ITC auto-posted via kirana-accounting, status="approved"
    ✓

15. WhatsApp accounting command:
    - Mock LLM response for "Sold ₹5000 to Acme Corp" → parsedType="sale", parsedJson={party:"Acme Corp", amount:5000}
    - parseCommand → MsmeAiWaCommand created with status="parsed"
    - executeCommand → UniversalInvoice (kind="invoice") created for 5000, linked to Acme Corp contact, JournalEntry posted
    ✓

16. AI vendor negotiation:
    - Create product "Steel Rods" with 3 suppliers at different prices (last 90 days): Supplier A avg=50, B avg=55, C avg=52
    - compareSupplierPrices → returns 3 suppliers sorted by avgPrice asc, Supplier A isBestSource=true
    - suggestCheapestSource → Supplier A, savingsVsAvg=4%, savingsPct=4%
    - negotiateHint → LLM returns a Hindi/English hint mentioning Supplier A as cheapest
    ✓
```

### 2.6 Acceptance criteria

- [ ] Payroll run for 35 employees completes in < 5 seconds
- [ ] BOM with 50 components computes standard cost correctly
- [ ] Work order auto-closes when completedQty ≥ plannedQty
- [ ] Shop floor wastage > 5% triggers cost-variance alert
- [ ] Job work 57F4 challan PDF generates correctly
- [ ] Service request SLA breach auto-detected + alert sent
- [ ] Timesheet auto-billing: billable timesheets create draft invoice
- [ ] Project budget consumed ≥ 80% triggers alert to PM
- [ ] Service delivery with customer signature + photos records correctly
- [ ] AI invoice OCR extracts GSTIN + HSN summary with > 80% accuracy on clean bills
- [ ] WhatsApp "Sold ₹5000 to Acme Corp" creates UniversalInvoice + ledger entry in < 5 seconds
- [ ] Vendor negotiation hint displays savings % vs average
- [ ] Customer LTV correctly identifies VIP customers (top 10% by RFM)
- [ ] Dunning letter PDF generates at all 5 levels
- [ ] 14+ test cases pass
- [ ] Lint clean
- [ ] Dev server healthy

### 2.7 Estimated LOC for Phase 2: ~5,500

- Schema additions: ~300
- 11 lib files: ~2,500
- 45 API routes: ~1,500
- 6 new dashboard tabs: ~900
- Test file: ~500

---

## PHASE 3 — Government Schemes + AI Forecasting + E-commerce Catalog (6-8 weeks, ~5,500 LOC)

**Goal:** Add government scheme eligibility + applications (MUDRA / PMEGP / CLCSS / CGTMSE / Stand-Up / TUFS / ASPIRE / Innovative), AI cash-flow forecast + late-payer prediction + smart payment reminders (5-level escalation), festival demand forecast, UPI AutoPay subscription tracking, customer LTV scoring (already in Phase 2), ASSET e-commerce catalog listing + order intake, multi-channel service booking (reuses clinic-appointment-booking module for `isBookable=true` services).

### 3.1 Prisma models (append at end of schema.prisma)

```prisma
// ─── MSME Phase 3: Government schemes + AI forecasting + e-commerce ──────────

// (Existing v1 schema for: MsmeSchemeEligibility, MsmeFinancialSnapshot,
// MsmeCashFlowForecast, MsmeMudraApplication, MsmePmegpApplication,
// MsmeCgtmseApplication, MsmeUpiAutopaySubscription, MsmeUpiAutopayPayment,
// MsmeFestivalDemandForecast — same as v1 prompt. See worklog lines 15220-15440
// for the exact field definitions.)

// ─── NEW: E-commerce catalog listing for ASSET app ──────────────────────────

model MsmeEcomListing {
  id              String   @id @default(cuid())
  tenantId        String
  productId       String?  // FK to MsmeProduct (if listing a product)
  serviceId       String?  // FK to MsmeService (if listing a service)
  // Listing metadata
  title           String   // product/service name (denormalized for fast ASSET queries)
  slug            String   // URL-friendly (denormalized)
  description     String?
  shortDescription String?
  imageUrl        String?  // primary image URL (denormalized)
  price           Float    @default(0)  // active sale price (denormalized — synced from MsmePriceList or product.salePrice)
  mrp             Float?
  discountPct     Float    @default(0)  // computed from price vs mrp
  categoryPath    String?  // denormalized: "Textile > Saree > Banarasi Silk"
  // ASSET listing config
  assetCategoryId String?  // ASSET-side category (Health & Well-being / Local Business / Services / etc.)
  isB2c           Boolean  @default(true)  // visible to consumers
  isB2b           Boolean  @default(false)  // visible to B2B buyers (wholesale/distributor)
  minOrderQty     Float    @default(1)
  maxOrderQty     Float    @default(100)  // per order cap
  // Inventory availability
  stockQty        Float    @default(0)  // denormalized from InventoryItem (synced on stock change)
  isAvailable    Boolean  @default(true)  // false when out of stock
  // SEO
  metaTitle       String?
  metaDescription String?
  // Listing status
  status          String   @default("draft") // draft|active|paused|archived
  publishedAt    DateTime?
  // Audit
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  product         MsmeProduct? @relation(fields: [productId], references: [id], onDelete: Cascade)
  service         MsmeService? @relation(fields: [serviceId], references: [id], onDelete: Cascade)
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  orders          MsmeEcomOrder[]
  @@index([tenantId, status])
  @@index([assetCategoryId, isB2c])
  @@index([isAvailable])
}

model MsmeEcomOrder {
  id              String   @id @default(cuid())
  tenantId        String
  orderNumber     String   // EO-00001 (sequential per tenant)
  // Customer
  consumerId      String?  // FK to AssetConsumer (if registered)
  customerName    String
  customerPhone   String
  customerEmail   String?
  customerAddress String?
  customerCity    String?
  customerState   String?
  customerPincode String?
  // Order type
  orderType       String   @default("b2c") // b2c|b2b
  // Items (JSON: [{listingId, productId/serviceId, name, qty, unitPrice, lineTotal}])
  itemsJson       String
  // Totals
  subtotal        Float    @default(0)
  discountAmount  Float    @default(0)
  shippingCharges Float    @default(0)
  taxAmount       Float    @default(0)
  grandTotal      Float    @default(0)
  // Payment
  paymentStatus   String   @default("pending") // pending|paid|refunded|partial|failed
  paymentMethod   String?  // upi|cod|card|net_banking|wallet
  paymentGatewayRef String? // Razorpay/Cashfree order ID
  paidAt          DateTime?
  // Fulfillment
  fulfillmentStatus String @default("pending") // pending|confirmed|packed|shipped|delivered|cancelled|returned
  trackingId      String?
  trackingUrl     String?
  courierPartner  String?
  shippedAt       DateTime?
  deliveredAt     DateTime?
  // Linked invoice (auto-created on order confirmation)
  invoiceId       String?  // FK to UniversalInvoice
  // E-way bill (if turnover >= 5cr)
  ewayBillNumber  String?
  // Booking channel
  bookingChannel  String   @default("asset_app") // asset_app|whatsapp|instagram|website|manual
  // Audit
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  listings        MsmeEcomOrderItem[]
  @@unique([tenantId, orderNumber])
  @@index([tenantId, status])
  @@index([consumerId])
  @@index([paymentStatus])
  @@index([fulfillmentStatus])
}

model MsmeEcomOrderItem {
  id              String   @id @default(cuid())
  tenantId        String
  orderId         String
  listingId       String?  // FK to MsmeEcomListing
  productId       String?
  serviceId       String?
  name            String   // denormalized snapshot
  skuCode         String?
  qty             Float
  unitPrice       Float
  discountPct     Float    @default(0)
  lineTotal       Float
  createdAt       DateTime @default(now())
  order           MsmeEcomOrder @relation(fields: [orderId], references: [id], onDelete: Cascade)
  listing         MsmeEcomListing? @relation(fields: [listingId], references: [id], onDelete: SetNull)
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([orderId])
  @@index([listingId])
}

// ─── NEW: ASSET catalog review ────────────────────────────────────────────────

model MsmeEcomReview {
  id              String   @id @default(cuid())
  tenantId        String
  listingId       String?  // FK to MsmeEcomListing
  orderId         String?  // FK to MsmeEcomOrder (the order that triggered this review)
  consumerId      String?  // FK to AssetConsumer
  reviewerName    String
  rating          Int      // 1-5
  title           String?
  body            String?
  photosJson      String?  // JSON array of image URLs
  isVerifiedPurchase Boolean @default(false)
  ownerReply      String?
  ownerRepliedAt  DateTime?
  status          String   @default("published") // published|hidden|flagged
  createdAt       DateTime @default(now())
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, listingId])
  @@index([rating])
  @@index([status])
}

// ─── NEW: UPI AutoPay subscription tracking ───────────────────────────────────

model MsmeUpiAutopaySubscription {
  id              String   @id @default(cuid())
  tenantId        String
  customerContactId String
  subscriptionRef String   @unique  // UPI AutoPay mandate reference (UMRN)
  customerVpa     String   // Virtual Payment Address (e.g. customer@upi)
  amount          Float    // per cycle
  frequency       String   // monthly|weekly|quarterly|yearly|adhoc
  startDate       DateTime
  endDate         DateTime?
  nextChargeDate  DateTime
  status          String   @default("active") // active|paused|cancelled|expired|failed
  pauseUntil      DateTime?
  cancelReason    String?
  linkedInvoiceId String?  // the original UniversalInvoice that started this subscription
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  payments        MsmeUpiAutopayPayment[]
  @@index([tenantId, status])
  @@index([nextChargeDate])
}

model MsmeUpiAutopayPayment {
  id              String   @id @default(cuid())
  tenantId        String
  subscriptionId  String
  chargeDate      DateTime
  amount          Float
  status          String   @default("pending") // pending|success|failed|refunded
  upiRefNumber    String?
  failureReason   String?
  linkedInvoiceId String?  // FK to UniversalInvoice (the invoice this payment settles)
  createdAt       DateTime @default(now())
  subscription    MsmeUpiAutopaySubscription @relation(fields: [subscriptionId], references: [id], onDelete: Cascade)
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([subscriptionId, chargeDate])
  @@index([status])
}

// ─── NEW: Festival demand forecast (per-MSME, per-festival) ──────────────────

model MsmeFestivalDemandForecast {
  id              String   @id @default(cuid())
  tenantId        String
  festivalName    String   // "Diwali 2026", "Eid 2026", "Wedding Season 2026-27"
  festivalDate    DateTime
  daysUntilFestival Int
  // Per-product forecast (JSON: [{productId, productName, lastYearSoldQty, currentStock, suggestedReorderQty, expectedLiftPct}])
  productForecastsJson String?
  // Summary
  totalReorderQty Int
  totalReorderValue Float
  generatedAt     DateTime @default(now())
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, festivalDate])
}
```

### 3.2 Lib file specs (under `src/lib/msme-erp/`)

**3.2.1 `scheme-eligibility-service.ts` (~250 LOC)** — Same as v1 prompt. Computes eligibility score for all 8 schemes. (See worklog lines 14900-14920 area.)

**3.2.2 `mudra-application-service.ts` (~280 LOC)** — Same as v1 prompt. DPR generation + PDF.

**3.2.3 `pmegp-application-service.ts` (~250 LOC)** — Same as v1 prompt.

**3.2.4 `cgtmse-application-service.ts` (~180 LOC)** — Same as v1 prompt.

**3.2.5 `cash-flow-forecast-service.ts` (~350 LOC)** — Same as v1 prompt + LLM narrative. Per-debtor historical payment pattern + upcoming payables + recurring expenses → 90-day forecast.

**3.2.6 `smart-reminder-service.ts` (~320 LOC)** — 5-level escalation ladder (gentle / firm / final_notice / samadhaan_ref / legal_notice). Cron checks daily for due / 3 / 15 / 30 / 60 days past due. Sends WhatsApp (level 1-3) / Email + WhatsApp (level 4) / formal letter (level 5). Logs each to MsmeAiReminderLog.

**3.2.7 `festival-demand-service.ts` (~200 LOC)** — Festival demand forecast.
- `getFestivalsInNextDays(tenantId, days = 60)` → list of upcoming Indian festivals + their dates + days until festival. Reuses kirana-festivals.ts.
- `computeFestivalForecast(tenantId, festivalName)` → for each product sold during last year's same festival (via UniversalInvoiceItem joins), compute: `lastYearSoldQty`, `currentStock` (from InventoryItem), `suggestedReorderQty = max(0, lastYearSoldQty × 1.15 - currentStock)` (15% buffer), `expectedLiftPct` (per-category seasonal multiplier). Creates `MsmeFestivalDemandForecast` with `productForecastsJson`. Returns the forecast.
- `getFestivalForecast(tenantId, festivalName)` → cached forecast
- `getActiveFestivalAlerts(tenantId)` → top 5 festivals in next 30 days with their reorder suggestions

**3.2.8 `upi-autopay-service.ts` (~220 LOC)** — UPI AutoPay subscription tracking.
- `createSubscription(tenantId, input: { customerContactId, customerVpa, amount, frequency, startDate, endDate?, linkedInvoiceId? })` → `MsmeUpiAutopaySubscription`. In dev: mock UMRN generation. In prod: POST to NPCI UPI AutoPay API (via bank PSP). Returns the subscription.
- `getSubscriptions(tenantId, filter: { status?, customerContactId? })` → list
- `pauseSubscription(tenantId, subscriptionId, untilDate?)` → status="paused" + pauseUntil
- `resumeSubscription(tenantId, subscriptionId)` → status="active"
- `cancelSubscription(tenantId, subscriptionId, reason)` → status="cancelled"
- `chargeSubscriptions(tenantId)` → cron — for all active subscriptions with `nextChargeDate <= today`, attempt charge. In dev: mock success (creates MsmeUpiAutopayPayment status="success"). In prod: POST to NPCI. On success: creates UniversalPayment + links to original invoice (settles it). On failure: marks payment failed + alerts owner. Advances `nextChargeDate` by frequency (monthly: +30d, weekly: +7d, etc.).
- `getUpcomingCharges(tenantId, days = 7)` → subscriptions with `nextChargeDate` in next N days, for owner's cash flow planning.

**3.2.9 NEW `ecom-listing-service.ts` (~350 LOC)** — ASSET catalog listing.
- `publishListing(tenantId, input: { productId?, serviceId?, assetCategoryId?, isB2c?, isB2b?, minOrderQty?, maxOrderQty?, status? })` → creates `MsmeEcomListing` from the product/service. Denormalizes: `title` = product.name, `slug` = product.slug, `price` = product.salePrice (or active price list price for `walker_in` segment), `mrp` = product.mrp, `imageUrl` = primary product image URL, `categoryPath` = getCategoryPath(category). Sets `status="draft"` if `status` not provided. Returns the listing.
- `activateListing(tenantId, listingId)` → status="active" + publishedAt=now. Re-validates that the product has at least one image + a description + an HSN/GST. Returns 422 if invalid.
- `pauseListing(tenantId, listingId)` → status="paused" (temporarily hidden from ASSET)
- `archiveListing(tenantId, listingId)` → status="archived" (permanently removed)
- `syncListingFromCatalog(tenantId, listingId)` → re-fetches product/service data → updates title/slug/price/mrp/imageUrl/categoryPath on the listing. Useful when the underlying product is edited.
- `syncListingStock(tenantId, listingId)` → updates `stockQty` from InventoryItem + sets `isAvailable=false` if stock=0. Called automatically on every StockMovement for the linked product.
- `getListings(tenantId, filter: { status?, isB2c?, isB2b?, assetCategoryId?, page, pageSize })` → paginated list (for the MSME owner's dashboard).
- `getPublicListings(filter: { tenantId?, assetCategoryId?, search?, priceMin?, priceMax?, isB2c?, isB2b?, page, pageSize, sortBy })` → PUBLIC API (no auth) for ASSET app. Returns active listings with denormalized fields for fast read.

**3.2.10 NEW `ecom-order-service.ts` (~450 LOC)** — ASSET order intake.
- `createEcomOrder(tenantId, input: { consumerId?, customerName, customerPhone, customerEmail?, customerAddress?, customerCity?, customerState?, customerPincode?, orderType, items: [{listingId, qty}], bookingChannel?, paymentMethod? })` → `MsmeEcomOrder`. Validates each item's listing is active + isAvailable. Computes per-item `lineTotal = qty × listing.price × (1 - discountPct/100)`. Computes `subtotal`, `taxAmount` (sum of CGST+SGST per item based on product.gstRate), `grandTotal = subtotal + shippingCharges + taxAmount - discountAmount`. Auto-generates `orderNumber` (EO-00001 sequential). On creation, posts a real-time WebSocket event `ecom:order_created` to the tenant's clinic room (reuses clinic-realtime mini-service). Returns the order.
- `confirmOrder(tenantId, orderId)` → status="confirmed" + auto-creates `UniversalInvoice` (kind="invoice", customerName, items, grandTotal, status="sent"). Sets `invoiceId` on the order. Sends ASSET push notification to consumer ("Your order is confirmed!"). Returns the order + invoice.
- `markPacked(tenantId, orderId)` → fulfillmentStatus="packed"
- `markShipped(tenantId, orderId, input: { trackingId, courierPartner })` → fulfillmentStatus="shipped" + shippedAt=now. If MSME turnover ≥ ₹5cr, auto-generate e-way bill (reuses kirana-gst.ts). Sends ASSET push notification ("Your order is shipped! Track: <trackingUrl>").
- `markDelivered(tenantId, orderId)` → fulfillmentStatus="delivered" + deliveredAt=now. Auto-trigger review request (24h later) to consumer.
- `cancelOrder(tenantId, orderId, reason)` → fulfillmentStatus="cancelled". Refunds if paid (via Razorpay/Cashfree refund API). Restocks (StockMovement IN for each item).
- `processPayment(tenantId, orderId, input: { paymentGatewayRef, amount, paymentMethod })` → marks paymentStatus="paid" + paidAt=now. Creates `UniversalPayment` linked to the order's invoice. Sends ASSET push ("Payment received!").
- `getOrders(tenantId, filter: { status?, paymentStatus?, fulfillmentStatus?, dateRange?, page, pageSize })` → paginated list (for the MSME owner's dashboard)
- `getOrderDetail(tenantId, orderId)` → order + items + linked invoice + linked ecom reviews
- `getConsumerOrders(consumerId, filter: { status?, page, pageSize })` → for the ASSET app's "My Orders" view
- `checkEwayBillRequired(tenantId, order)` → returns true if MSME turnover ≥ ₹5cr AND consignment value ≥ ₹50K AND order has shippable products. (Inter-state + most intra-state threshold.)

**3.2.11 NEW `ecom-review-service.ts` (~180 LOC)** — Customer reviews.
- `createReview(tenantId, input: { listingId, orderId, consumerId, reviewerName, rating, title?, body?, photosJson? })` → `MsmeEcomReview`. Auto-sets `isVerifiedPurchase=true` if the consumer has a delivered order for this listing.
- `getReviews(tenantId, filter: { listingId?, rating?, status?, page, pageSize })` → paginated list, sorted by `isVerifiedPurchase desc, createdAt desc`.
- `getAverageRating(tenantId, listingId)` → `{ avgRating, totalReviews, verifiedCount, ratingDistribution: {1: x, 2: y, ...} }`
- `replyToReview(tenantId, reviewId, reply)` → sets `ownerReply` + `ownerRepliedAt`
- `hideReview(tenantId, reviewId, reason)` → status="hidden"
- `flagReview(tenantId, reviewId, reason)` → status="flagged" (for moderation queue)

**3.2.12 NEW `customer-ltv-recompute-service.ts` (~120 LOC)** — Cron-driven LTV recompute.
- `recomputeAllLtv(tenantId)` → for each Contact with at least 1 paid invoice, recompute RFM + LTV tier. Upserts MsmeCustomerLtv. Returns count of recomputed customers.
- `recomputeLtvForContact(tenantId, contactId)` → single-customer recompute (called after each new invoice/payment)
- `getVipSuggestions(tenantId)` → for VIP customers, suggest loyalty offer / referral request (LLM-generated Hindi/English message)

**3.2.13 `asset-storefront-service.ts` (~150 LOC)** — MSME storefront on ASSET.
- `getStorefront(tenantId)` → returns the public storefront data: business name, logo, address, contact, categories with product counts, top-rated listings, recent reviews.
- `getStorefrontCategories(tenantId)` → returns the category tree with active listing counts per category (for navigation).
- `getStorefrontListings(tenantId, filter: { categoryId?, search?, sortBy?, page, pageSize })` → public listings (no auth).
- `getStorefrontReviews(tenantId, filter: { rating?, page, pageSize })` → recent reviews across all listings.

### 3.3 API route specs (under `src/app/api/v1/msme/`)

```
# Government schemes (existing v1)
GET    /api/v1/msme/schemes/eligibility             → checkAllSchemesEligibility
GET    /api/v1/msme/schemes/:code/eligibility       → checkSchemeEligibility (single scheme)
GET    /api/v1/msme/schemes                         → list all schemes + eligibility status
POST   /api/v1/msme/mudra/applications              → createMudraApplication
GET    /api/v1/msme/mudra/applications              → list
POST   /api/v1/msme/mudra/applications/[id]/generate-dpr → generateDprPdf
POST   /api/v1/msme/mudra/applications/[id]/submit  → submitApplication
POST   /api/v1/msme/pmegp/applications              → createPmegpApplication
POST   /api/v1/msme/cgtmse/applications             → createCgtmseApplication

# AI forecasting (existing v1 + new)
GET    /api/v1/msme/cash-flow/forecast              → getCashFlowForecast (query: days=90)
GET    /api/v1/msme/cash-flow/late-payers           → getLatePayerPrediction
POST   /api/v1/msme/smart-reminders/escalate        → escalateReminders (cron daily)
GET    /api/v1/msme/smart-reminders/log             → getReminderLog (filter: customerContactId, level, dateRange)

# Festival demand (NEW)
GET    /api/v1/msme/festivals/next                  → getFestivalsInNextDays (query: days=60)
POST   /api/v1/msme/festivals/forecast              → computeFestivalForecast (body: festivalName)
GET    /api/v1/msme/festivals/forecast/:name        → getFestivalForecast
GET    /api/v1/msme/festivals/active-alerts         → getActiveFestivalAlerts

# UPI AutoPay (NEW)
GET    /api/v1/msme/upi-autopay/subscriptions       → list (filter: status, customerContactId)
POST   /api/v1/msme/upi-autopay/subscriptions       → createSubscription
POST   /api/v1/msme/upi-autopay/subscriptions/[id]/pause → pauseSubscription
POST   /api/v1/msme/upi-autopay/subscriptions/[id]/resume → resumeSubscription
POST   /api/v1/msme/upi-autopay/subscriptions/[id]/cancel → cancelSubscription
POST   /api/v1/msme/upi-autopay/charge              → chargeSubscriptions (cron daily)
GET    /api/v1/msme/upi-autopay/upcoming-charges    → getUpcomingCharges (query: days=7)

# Customer LTV (NEW)
GET    /api/v1/msme/customer-ltv                    → getAllLtv (filter: tier)
GET    /api/v1/msme/customer-ltv/:contactId         → getCustomerLtv
POST   /api/v1/msme/customer-ltv/recompute          → recomputeAllLtv (cron)
GET    /api/v1/msme/customer-ltv/vip-suggestions    → getVipSuggestions

# E-commerce listings (NEW)
GET    /api/v1/msme/ecom/listings                    → owner's list (filter: status, isB2c, isB2b, page, pageSize)
POST   /api/v1/msme/ecom/listings                    → publishListing
PATCH  /api/v1/msme/ecom/listings/[id]               → update listing
POST   /api/v1/msme/ecom/listings/[id]/activate     → activateListing
POST   /api/v1/msme/ecom/listings/[id]/pause        → pauseListing
POST   /api/v1/msme/ecom/listings/[id]/archive      → archiveListing
POST   /api/v1/msme/ecom/listings/[id]/sync          → syncListingFromCatalog

# E-commerce orders (NEW)
GET    /api/v1/msme/ecom/orders                      → owner's order list (filter: status, paymentStatus, fulfillmentStatus, dateRange)
POST   /api/v1/msme/ecom/orders                     → createEcomOrder (called by ASSET app)
GET    /api/v1/msme/ecom/orders/[id]                 → owner's order detail
POST   /api/v1/msme/ecom/orders/[id]/confirm        → confirmOrder (creates UniversalInvoice)
POST   /api/v1/msme/ecom/orders/[id]/pack           → markPacked
POST   /api/v1/msme/ecom/orders/[id]/ship           → markShipped (auto e-way bill if turnover >= 5cr)
POST   /api/v1/msme/ecom/orders/[id]/deliver        → markDelivered
POST   /api/v1/msme/ecom/orders/[id]/cancel         → cancelOrder
POST   /api/v1/msme/ecom/orders/[id]/pay            → processPayment

# E-commerce reviews (NEW)
GET    /api/v1/msme/ecom/reviews                    → list (filter: listingId, rating, status)
POST   /api/v1/msme/ecom/reviews                    → createReview
GET    /api/v1/msme/ecom/listings/[id]/rating       → getAverageRating
POST   /api/v1/msme/ecom/reviews/[id]/reply         → replyToReview
POST   /api/v1/msme/ecom/reviews/[id]/hide          → hideReview
POST   /api/v1/msme/ecom/reviews/[id]/flag          → flagReview

# Public storefront (no auth)
GET    /api/v1/msme/storefront/:tenantSlug          → getStorefront
GET    /api/v1/msme/storefront/:tenantSlug/categories → getStorefrontCategories
GET    /api/v1/msme/storefront/:tenantSlug/listings → getStorefrontListings
GET    /api/v1/msme/storefront/:tenantSlug/reviews  → getStorefrontReviews

# Consumer-facing (for ASSET app — consumer auth, no MSME auth)
GET    /api/v1/msme/consumer/orders                 → getConsumerOrders (consumer token)
POST   /api/v1/msme/consumer/orders/:id/review     → createReview (after delivery)
```

**Total Phase 3: ~35 API routes.**

### 3.4 Dashboard tab additions

6 new dashboard tabs:

17. **Government Schemes** — eligibility score per scheme (PMEGP/CLCSS/CGTMSE/Stand-Up/TUFS/MUDRA/ASPIRE/Innovative). For each scheme: status (eligible/partially/not-eligible), matched criteria, missing criteria, suggested action, apply link. MUDRA / PMEGP / CGTMSE application buttons + DPR PDF generation.
18. **AI Forecasting** — cash flow forecast chart (90-day), late-payer prediction, smart reminder escalation log.
19. **Festival Demand** — upcoming festivals + per-product reorder suggestions + total reorder value.
20. **UPI AutoPay** — active subscriptions + upcoming charges + payment history + pause/resume/cancel.
21. **ASSET Catalog** — e-commerce listings (active / paused / archived) + create / edit / activate / pause / sync buttons + per-listing review panel + average rating.
22. **ASSET Orders** — order kanban (Pending / Confirmed / Packed / Shipped / Delivered / Cancelled) + per-order detail (items, customer, payment, fulfillment, e-way bill) + confirm / pack / ship / deliver buttons.

### 3.5 Testing requirements (`tests/phase3-msme-premium.test.ts`, ~550 LOC, ≥15 test cases)

```
1. Scheme eligibility — PMEGP for a micro textile MSME:
   - Create MsmeActivityProfile with primaryActivityType="manufacturing", subTypes=["textile"], classification="micro", investmentInr=500000, turnoverInr=30000000
   - checkSchemeEligibility for PMEGP → eligibilityScore=85, matchedCriteria=["micro", "manufacturing", "investment <= 50L"], missingCriteria=["new enterprise (age < 12 months)"]
   - applyLink = "https://kviconline.gov.in/pmegp/"
   ✓

2. MUDRA application + DPR:
   - Create MsmeFinancialSnapshot for a micro services MSME
   - createMudraApplication with category="shishu" (loan <= 50000), purpose="Working capital for IT services business"
   - generateDprPdf → PDF URL with project cost breakdown + 5-year revenue projection + employment generation
   - submitApplication → status="submitted", mock ack number
   ✓

3. CLCSS eligibility + application:
   - Create a small manufacturing MSME with a term loan from a bank
   - checkSchemeEligibility for CLCSS → eligible, with applyLink to "https://dcmsme.gov.in/schemes/CLCSS.htm"
   - Apply through the dashboard → application created
   ✓

4. Cash flow forecast:
   - Seed 12 months of historical UniversalInvoices + Bills + Expenses
   - getCashFlowForecast for next 90 days → returns daily forecast (inflow, outflow, net, cumulative_balance)
   - LLM narrative returns a Hindi/English summary paragraph
   - Verify forecast accuracy on past data: re-run for past 30 days, compare to actuals, error margin < 15%
   ✓

5. Smart reminder escalation — Level 1 (due date):
   - Create UniversalInvoice due today + paymentStatus="unpaid"
   - escalateReminders → MsmeAiReminderLog created with level=1, channel="whatsapp", status="sent"
   - Verify WhatsApp template "gentle reminder" was sent (mock)
   ✓

6. Smart reminder escalation — Level 4 (30 days past due):
   - Create UniversalInvoice due 30 days ago + paymentStatus="unpaid"
   - escalateReminders → MsmeAiReminderLog created with level=4, channel="whatsapp+email"
   - Verify message includes Samadhaan reference + compound interest computation (3x bank rate)
   ✓

7. Festival demand forecast:
   - Seed 12 months of sales, with a spike during last year's Diwali (Oct 2025)
   - computeFestivalForecast for "Diwali 2026" → returns per-product forecast
   - For each product sold during last year's Diwali: lastYearSoldQty, currentStock, suggestedReorderQty = lastYearSoldQty × 1.15 - currentStock
   - totalReorderValue = sum of (suggestedReorderQty × costPrice)
   ✓

8. UPI AutoPay subscription:
   - createSubscription with customerVpa="acme@upi", amount=2000, frequency="monthly", startDate=2026-01-01
   - chargeSubscriptions (mock) → MsmeUpiAutopayPayment created with status="success", upiRefNumber generated, linked invoice settled
   - pauseSubscription → status="paused", chargeSubscriptions skips it
   - resumeSubscription → status="active"
   - cancelSubscription → status="cancelled"
   ✓

9. Customer LTV recompute:
   - Create a customer with 12 invoices in last 12 months totaling 240000
   - recomputeAllLtv → MsmeCustomerLtv upserted, ltvTier="vip" (top 10% by RFM)
   - Create a customer with last order 200 days ago → ltvTier="at_risk"
   - getVipSuggestions returns a Hindi/English suggestion for the VIP customer
   ✓

10. E-commerce listing — publish:
    - Create MsmeProduct "Banarasi Saree" with 1 image + description + HSN + GST
    - publishListing → MsmeEcomListing created with status="draft", denormalized fields (title, slug, price, mrp, imageUrl, categoryPath)
    - activateListing → status="active", publishedAt=now
    - syncListingFromCatalog after editing the product → listing fields re-synced
    - syncListingStock after a StockMovement → listing.stockQty updated, isAvailable flipped if 0
    ✓

11. E-commerce order — create + confirm + ship + deliver:
    - Create a consumer (AssetConsumer) + 2 active listings
    - createEcomOrder with items=[{listing1, qty=2}, {listing2, qty=1}] → MsmeEcomOrder created, orderNumber generated, totals computed (subtotal + tax + grandTotal)
    - confirmOrder → UniversalInvoice created (kind="invoice"), order.invoiceId set, ASSET push sent to consumer
    - markPacked → fulfillmentStatus="packed"
    - markShipped with trackingId + courierPartner → fulfillmentStatus="shipped", e-way bill auto-generated (if turnover >= 5cr), ASSET push sent
    - markDelivered → fulfillmentStatus="delivered", auto-schedule review request (24h later)
    ✓

12. E-commerce order — cancel + refund:
    - Create an order + processPayment → paymentStatus="paid"
    - cancelOrder with reason="customer requested" → fulfillmentStatus="cancelled", refund initiated (mock Razorpay), StockMovement IN for restock
    ✓

13. E-commerce reviews:
    - After delivery, createReview with rating=5, body="Great quality!", photosJson=[photo1.jpg]
    - Auto-sets isVerifiedPurchase=true (consumer has delivered order)
    - getAverageRating → avgRating=5, totalReviews=1, verifiedCount=1
    - replyToReview with ownerReply="Thank you!" → ownerRepliedAt set
    - getReviews sorted by isVerifiedPurchase desc, createdAt desc
    ✓

14. Public storefront:
    - getStorefront by tenantSlug → returns business name, logo, address, categories with product counts, top-rated listings, recent reviews
    - getStorefrontListings with search="saree" → returns matching active listings
    - getStorefrontCategories → category tree with active listing counts
    - No auth required (public)
    ✓

15. Consumer-facing order history:
    - getConsumerOrders for a consumer → returns their orders sorted by createdAt desc
    - Each order shows items + status + trackingUrl (if shipped)
    - createReview endpoint available only for orders with fulfillmentStatus="delivered"
    ✓

16. Section 43B(h) alert (full flow):
    - Create a Bill from a supplier with paymentDueDate 50 days ago + paymentStatus="unpaid"
    - checkSection43BhAlert returns the alert
    - Dashboard shows "You will lose deduction u/s 43B(h) for invoice X if not paid within FY"
    ✓
```

### 3.6 Acceptance criteria

- [ ] Scheme eligibility checker correctly identifies PMEGP eligibility for a micro textile MSME
- [ ] MUDRA DPR PDF generates with all required fields (project cost, 5-year projection, employment)
- [ ] Cash flow forecast for next 90 days has < 15% error margin (vs actuals)
- [ ] Smart payment reminder escalation ladder fires at correct days past due (0/3/15/30/60)
- [ ] Festival demand forecast suggests correct SKU mix for Diwali (per-category seasonal multiplier)
- [ ] Customer LTV correctly identifies VIP customers (top 10% by RFM)
- [ ] UPI AutoPay subscription tracks recurring mandates + charges + pause/resume/cancel
- [ ] ASSET catalog shows 10,000+ listings with image + price + description
- [ ] ASSET order creates UniversalInvoice within 2 seconds
- [ ] E-commerce order lifecycle: create → confirm → pack → ship → deliver works end-to-end
- [ ] E-way bill auto-generated when turnover ≥ ₹5cr AND consignment ≥ ₹50K
- [ ] Customer reviews with verified-purchase flag + owner reply
- [ ] Public storefront renders correctly without auth
- [ ] 15+ test cases pass
- [ ] Lint clean
- [ ] Dev server healthy

### 3.7 Estimated LOC for Phase 3: ~5,500

- Schema additions: ~250
- 13 lib files: ~2,300
- 35 API routes: ~1,500
- 6 new dashboard tabs: ~1,000
- Test file: ~550

---

## SUMMARY — TOTAL ESTIMATED LOC ACROSS ALL 3 PHASES: ~16,000

| Component | Phase 1 | Phase 2 | Phase 3 | Total |
|---|---|---|---|---|
| Prisma schema additions | 400 | 300 | 250 | 950 |
| Lib files (count / LOC) | 14 / 2,300 | 11 / 2,500 | 13 / 2,300 | 38 / 7,100 |
| API routes (count / LOC) | 35 / 1,200 | 45 / 1,500 | 35 / 1,500 | 115 / 4,200 |
| Dashboard tabs (count / LOC) | 10 / 900 | 6 / 900 | 6 / 1,000 | 22 / 2,800 |
| Test files (count / LOC) | 1 / 400 | 1 / 500 | 1 / 550 | 3 / 1,450 |
| **Total LOC** | **~5,000** | **~5,500** | **~5,500** | **~16,000** |

### Build order (strictly sequential — each phase depends on the previous)

1. **Phase 1 (Weeks 1-6)**: Catalog + Compliance + Accounting Core
   - Schema additions (MsmeActivityProfile, MsmeUdyamProfile, MsmeBranch, MsmeProductCategory, MsmeProduct, MsmeProductVariant, MsmeProductImage, MsmeService, MsmePriceList, MsmeTdsChallan, MsmeTdsReturn, MsmeSamadhaanFiling) → `bun run db:push`
   - 14 lib files under `src/lib/msme-erp/`
   - 35 API routes under `src/app/api/v1/msme/`
   - 10 dashboard tabs
   - `tests/phase1-msme-erp.test.ts` — 14 test cases
   - Verify all tests pass + lint clean + dev server healthy + Agent Browser self-verify

2. **Phase 2 (Weeks 7-12)**: Manufacturing + Service Operations + Payroll + AI
   - Schema additions (MsmePayrollRun, MsmePayslip, MsmePfEsiReturn, MsmeBom, MsmeWorkOrder, MsmeShopFloorEntry, MsmeJobWorkOrder, MsmeJobWorkReturn, MsmeAiInvoiceOcr, MsmeAiWaCommand, MsmeServiceRequest, MsmeTimesheet, MsmeProject, MsmeProjectMilestone, MsmeServiceDelivery, MsmeCustomerLtv, MsmeDunningLetter) → `bun run db:push`
   - 11 lib files under `src/lib/msme-erp/`
   - 45 API routes under `src/app/api/v1/msme/`
   - 6 new dashboard tabs
   - `tests/phase2-msme-growth.test.ts` — 16 test cases
   - Verify all tests pass + Phase 1 regression check + lint clean + dev server healthy + Agent Browser self-verify

3. **Phase 3 (Weeks 13-20)**: Government Schemes + AI Forecasting + E-commerce
   - Schema additions (MsmeSchemeEligibility, MsmeFinancialSnapshot, MsmeCashFlowForecast, MsmeMudraApplication, MsmePmegpApplication, MsmeCgtmseApplication, MsmeUpiAutopaySubscription, MsmeUpiAutopayPayment, MsmeFestivalDemandForecast, MsmeEcomListing, MsmeEcomOrder, MsmeEcomOrderItem, MsmeEcomReview, MsmeAiReminderLog, MsmeVendorNegotiationHint) → `bun run db:push`
   - 13 lib files under `src/lib/msme-erp/`
   - 35 API routes under `src/app/api/v1/msme/`
   - 6 new dashboard tabs
   - `tests/phase3-msme-premium.test.ts` — 16 test cases
   - Verify all tests pass + Phase 1+2 regression check + lint clean + dev server healthy + Agent Browser self-verify

### Cron jobs needed (added to existing cron infrastructure)

```
* * * * *   POST /api/v1/msme/clinic-reminders/dispatch            # clinic reminders (existing)
*/5 * * * * POST /api/v1/msme/clinic-appointments/mark-no-show    # clinic no-shows (existing)
0 2 * * *   POST /api/v1/msme/clinic-waitlist/expire-stale          # clinic waitlist expire (existing)
0 6 * * *   POST /api/v1/msme/smart-reminders/escalate             # MSME payment reminders daily
0 7 * * *   POST /api/v1/msme/upi-autopay/charge                   # MSME UPI AutoPay charges daily
0 8 * * *   POST /api/v1/msme/customer-ltv/recompute               # MSME LTV recompute daily
0 1 * * *   POST /api/v1/msme/festivals/forecast                   # MSME festival forecast daily
0 0 * * 1   POST /api/v1/msme/samadhaan/check-delayed-payments     # MSME Samadhaan check weekly
```

### Environment variables needed (new for MSME)

```bash
# Udyam portal integration (mock in dev)
UDYAM_PORTAL_API_URL=https://udyam.msm.gov.in/api
UDYAM_PORTAL_API_KEY=

# TDS rates (externalized for FY updates)
TDS_RATES_FY_2025_26=...  # JSON constant in src/lib/msme-erp/tds-rates.ts

# Professional tax slabs (per state)
PROF_TAX_SLABS_FILE=src/lib/msme-erp/prof-tax-slabs.json

# Government scheme portal URLs
PMEGP_PORTAL_URL=https://kviconline.gov.in/pmegp/
CLCSS_PORTAL_URL=https://dcmsme.gov.in/schemes/CLCSS.htm
CGTMSE_PORTAL_URL=https://cgtmse.in/
MUDRA_PORTAL_URL=https://www.mudra.org.in/
STANDUP_PORTAL_URL=https://www.standupmitra.in/
TUFS_PORTAL_URL=https://www.tuftscheme.org/

# E-invoice IRP + e-way bill (reuse from kirana-gst.ts env vars)
# (no new env vars)

# UPI AutoPay (NPCI via bank PSP)
UPI_AUTOPAY_PSP_URL=https://api.upiautopay.in
UPI_AUTOPAY_PSP_KEY=

# ASSET catalog (reuse from ASSET promotion system)
# (no new env vars)

# Z.AI LLM model names (reuse existing)
CASHFLOW_LLM_MODEL=glm-4-flash
NEGOTIATION_LLM_MODEL=glm-4-flash
WHATSAPP_ACCOUNTING_LLM_MODEL=glm-4-flash
DPR_LLM_MODEL=glm-4-flash
```

### ASSET mobile app integration notes

- MSME tenant with `subType` set appears on ASSET as a "Local Business" (manufacturing/trading/services).
- Storefront auto-generated from `MsmeEcomListing` (active listings).
- Categories from `MsmeProductCategory` drive the storefront navigation.
- ASSET consumer can:
  1. Browse the catalog (search + filter)
  2. Add to cart (B2C) / request quote (B2B)
  3. Place order (creates MsmeEcomOrder → owner notified)
  4. Pay via UPI (Razorpay/Cashfree)
  5. Track order (real-time status via WebSocket)
  6. Rate + review after delivery
  7. For `MsmeService` with `isBookable=true`: book a slot via existing ClinicAppointment module
- MSME owner can:
  1. Broadcast promotions / new product launches / festival offers via existing AssetPromotion system (free for followers, paid for non-followers)
  2. Respond to consumer reviews
  3. View storefront analytics (views, clicks, add-to-carts, orders, conversion rate)

### Regulatory compliance notes

- **GST**: Reuse kirana-gst.ts — HSN/SAC, intra/inter-state split, e-invoice for B2B ≥ ₹5cr, e-way bill for consignment ≥ ₹50K.
- **TDS/TCS**: All sections (194C/I/J/H/Q/R/192/A/K) — externalized rates, quarterly returns (24Q/26Q/27Q/27EQ), Form 16/16A.
- **MSME Samadhaan**: Form MSME-1 (buyer filing half-yearly) + Form 457 (supplier filing delayed payment case) + Section 43B(h) alert (buyers who delay > 45 days lose deduction).
- **Payroll**: PF (12% + 12%) + ESI (3.25% + 0.75%) + PT (state-specific) + TDS u/s 192. ECR (PF) + PSE (ESI) monthly returns. Form 16 (annual) + Form 16A (quarterly).
- **Udyam**: Registration number + classification + activity type. Verify via Udyam Assist Platform API (mock in dev).
- **DPDP Act 2023**: Reuse existing CustomerDataRequest flow. Consent required for storing customer personal data. Right to erasure. Data breach notification within 72h.
- **Telemedicine Practice Guidelines 2020** (for `isBookable=true` services that involve medical care): first consult video, no Schedule X drugs via telemed. (Most MSME services don't involve medical care — only clinic + ASSET health services.)
- **MCI Code of Ethics**: Doctors cannot advertise, but clinics can advertise services (vaccination camps, free checkup camps, generic service announcements). The AssetPromotion system already handles this distinction.

### End of master prompt v2.

**Total LOC: ~16,000 across 3 phases. ~38 lib files. ~115 API routes. ~22 dashboard tabs. ~46 test cases. ~14-20 weeks of effort.**

**Copy-paste each phase into a fresh MindStack AI coding session. Build strictly in order: Phase 1 → Phase 2 → Phase 3. Each phase is independently shippable but builds on the previous one's models + APIs.**

> **END OF MSME-ERP-MASTER-PROMPT-2026 v2.**
