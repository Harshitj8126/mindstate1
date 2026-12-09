# ELECTRONICS-ERP-MASTER-PROMPT-2026 (v1 — After-Sales Hub + Serial + AMC + AI)

> **PASTE EACH PHASE INTO A FRESH MINDSTACK AI CODING SESSION.**
> **Pre-requisite:** Read `/home/z/my-project/backups/ELECTRONICS-ERP-2026/PRD-v1.md` first to understand the 3 personas (Multi-brand Electronics Dealer Dinesh / Mobile + Accessories Reseller Maya / Appliance Authorized Dealer Anand), the 14-pain list, the segment sizing, the regulations, and the 3-phase plan summary.
> **Stack:** Next.js 16, Prisma (SQLite dev / PostgreSQL prod), shadcn/ui, z-ai-web-dev-sdk for AI (VLM/LLM/ASR/TTS), Firebase for consumer auth, WhatsApp via `whatsapp-service.ts`.
> **Reuse:** All existing kirana models + lib files. Do NOT duplicate UniversalInvoice / UniversalInvoiceItem / UniversalInvoiceTax / UniversalPayment / InventoryItem / StockMovement / Supplier / Bill / Expense / ExpenseCategory / BankAccount / JournalEntry / ChartOfAccounts / FinancialPeriod / PurchaseOrder / GoodsReceivedNote / PurchaseReturn / CustomerLedgerEntry / Contact / PosConnection / AssetPromotion / AssetPromotionSend / AssetPromotionClick / AssetPromotionWallet / AssetListing. Reuse kirana-gst / kirana-accounting / kirana-bank / kirana-supplier / kirana-bills / kirana-customer-ledger / kirana-purchase-orders / kirana-purchase-returns / kirana-reports / kirana-inventory / kirana-barcode / kirana-festivals / kirana-demand-forecast / kirana-bill-vision / kirana-ai-tools / kirana-audit-log / kirana-voice-input / kirana-invoice / kirana-image-preprocessor / ocr-service / gst-config / kirana-gst-report / kirana-promotions / kirana-ondc.
> **Extend (do not recreate):**
> - Existing Prisma models `ElecProduct` / `ElecSale` / `ElecServiceRequest` (lines ~4163-4251 in `prisma/schema.prisma`) — add fields via additive migration (no breaking change).
> - Existing API routes `/api/v1/electronics/products` / `/sales` / `/service-requests` / `/warranty-lookup` / `/dashboard` — extend with new query params / response fields; do not recreate.
> - Existing dashboard tab `src/components/dashboard/tabs/electronics-tab.tsx` (1,828 LOC) — add new sub-tabs inside the existing `<Tabs>`; new tab files only when a sub-tab exceeds ~400 LOC.
> - Existing test asset `test-assets/test-warranty-card.png` + `test-assets/test-ocr-pipeline.mjs` + `test-assets/generate-warranty-card.mjs` — extend the test cases (do not delete).
> **Naming conventions:**
> - All new Prisma models prefixed `Elec*` (e.g. `ElecSerial`, `ElecWarrantyCard`, `ElecTechnician`, `ElecAmcContract`, `ElecExchange`, `ElecInstallBooking`, `ElecEmiScheme`, `ElecEwasteLog`, `ElecExtWarrantyNudge`, `ElecServiceAssignment`).
> - All new lib files under `src/lib/elec-erp/`.
> - All new API routes under `src/app/api/v1/electronics/` (extend existing — do NOT recreate `/products`, `/sales`, `/service-requests`, `/warranty-lookup`, `/dashboard`).
> - All new dashboard tab files under `src/components/dashboard/tabs/elec-*.tsx` (only when a sub-tab exceeds ~400 LOC).
> - All new tests under `tests/phase1-elec-erp.test.ts` / `tests/phase2-elec-ai.test.ts` / `tests/phase3-elec-premium.test.ts`.
> - All new AI tool / agent registry entries under `src/lib/elec-erp/elec-ai-tools.ts` (extend existing `kirana-ai-tools.ts` pattern).

---

## PHASE 1 — Serial + Warranty + Service Core (4-6 weeks, ~5,000 LOC)

**Goal:** Turn the existing 3 Prisma models + 8 API routes + 1,828-line dashboard tab into a usable Electronics / Appliance Retail ERP for the 3 personas (Dinesh / Maya / Anand). Add **serial/IMEI tracking** + **multi-brand specs catalog** + **warranty management (standard + extended + AMC)** + **technician management** + **installation scheduling** + **exchange/buyback** + **EMI calculator** + **GST billing** (reuse kirana). Add **multi-branch + reports + dashboard**.

### 1.1 Extend `ElecProduct` + `ElecSale` + `ElecServiceRequest` (additive fields — no breaking change)

Append fields to `ElecProduct` (after existing `updatedAt`):

```prisma
// ─── Electronics Phase 1: catalog enrichment (additive) ────────────────────────
// Per-product detailed specs — JSON of category-specific attributes.
// Examples:
//   Mobile:    { screen:"6.7\"", processor:"A17 Pro", ram:"8GB", storage:"256GB",
//                camera:"48MP triple", battery:"4000mAh", os:"iOS 17",
//                connectivity:["5G","WiFi 6","Bluetooth 5.3","NFC"],
//                color:"Graphite", dimensions:"159.9x76.8x8.25mm", weight:"221g",
//                in_box:["iPhone","USB-C cable","documentation"] }
//   AC:        { capacity:"1.5 ton", star_rating:5, type:"Split inverter",
//                refrigerant:"R32", cooling_capacity:"18000 BTU",
//                power_consumption:"1450W", noise:"36dB",
//                dimensions_idu:"998x300x205mm", dimensions_odu:"845x555x300mm",
//                warranty_compressor:"10 years", warranty_pcb:"5 years",
//                connectivity:["WiFi","SmartThings"], in_box:["IDU","ODU","remote","manual"] }
//   TV:        { screen:"55\"", resolution:"4K UHD", panel:"QLED",
//                refresh:"120Hz", hdr:"HDR10+", smart_os:"Tizen",
//                hdmi:4, usb:2, sound:"40W", connectivity:["WiFi","BT","HDMI","USB"],
//                dimensions:"1232x712x59mm", weight:"18.5kg",
//                in_box:["TV","stand","remote","batteries","manual"] }
specsJson            String?   // JSON (above shape)
hsnCode              String?   // HSN — 8517 phones, 8471 laptops, 8528 TVs, 8418 fridges,
                              //        8415 ACs, 8450 washing machines, 8516 microwaves,
                              //        8518 audio, 8525 cameras, 8508 vacuums, 8421 water purifiers
gstRate              Float?    // 0/5/12/18/28 — per-product override; default by category
mrp                  Float?    // Maximum Retail Price (incl. GST)
costPrice            Float?    // dealer cost
barcode              String?   // EAN-13 / UPC / internal
brandCode            String?   // Samsung=SMSNG, LG=LG, Voltas=VOLT, etc. (for brand-filtered queries)
category             String    @default("General") // overrides existing; expanded enum:
                              // Mobile|Laptop|Tablet|TV|AC|Refrigerator|WashingMachine|
                              // Microwave|Vacuum|AirFryer|Mixer|Chimney|WaterPurifier|
                              // Camera|Speaker|TWS|Soundbar|Headphone|PowerBank|
                              // Charger|Cable|SmartWatch|SmartSpeaker|SmartHomeHub|
                              // Gaming|Accessory|Other
subCategory          String?   // e.g. "Split Inverter", "Front-Load", "OLED"
energyRating         Int?      // BEE star rating 1-5 (null if not applicable)
batchNo              String?   // batch / lot (for recalls)
supplierId           String?   // FK to Supplier
reorderLevel         Int       @default(5)
reservedStock        Int       @default(0)
imageUrls            String?   // JSON array of image URLs (Phase 1 — single imageId stays as-is)
isReturnable         Boolean   @default(true)
returnWindowDays     Int       @default(7)
isActive             Boolean   @default(true)
metaTitle            String?
metaDescription      String?
warrantyMonths       Int       @default(12)   // already exists; reinforced
extendedWarrantyOptionJson String?  // JSON: [{ provider:"Onsitego", months:24, price:2500 }, ...]
                                                  // [{ provider:"GoWarranty", months:36, price:3500 }]
recallAlert          Boolean   @default(false)  // true if manufacturer recall issued
bisCertNo            String?   // BIS CRS certificate number (Phase 3 — for tracking)
bisCertExpiry        DateTime?
tenantId             String    // already exists
// relations
supplier             Supplier? @relation(fields: [supplierId], references: [id], onDelete: SetNull)
serials              ElecSerial[]
warrantyCards        ElecWarrantyCard[]
exchangesOld         ElecExchange[] @relation("ExchangeOldProduct")
installs             ElecInstallBooking[]
@@index([hsnCode])
@@index([batchNo])
@@index([energyRating])
@@index([supplierId])
@@index([recallAlert])
```

Append fields to `ElecSale` (after existing `updatedAt`):

```prisma
// ─── Electronics Phase 1: sale enrichment (additive) ───────────────────────────
extendedWarrantyPurchased Boolean @default(false)
extendedWarrantyProvider String?  // Onsitego | GoWarranty | CoverFox | Dealer-Direct | null
extendedWarrantyPrice    Float?   // price paid for extended warranty
extendedWarrantyMonths   Int?     // 12/24/36
extendedWarrantyExpiry   DateTime?
amcContractId            String?  // FK to ElecAmcContract (if AMC purchased with sale)
amcExpiryDate            DateTime?
deliveryDate             DateTime?
installationStatus       String   @default("not_required")  // not_required|pending|scheduled|completed|failed
installationDate         DateTime?
branchId                 String?  // FK to ElecBranch (sale made at this branch)
salespersonId            String? // userId
emiSchemeId              String?  // FK to ElecEmiScheme (if EMI purchased)
emiAmountMonthly         Float?
emiTenureMonths          Int?
paymentMode              String?  // cash|upi|card|emi|exchange|split|wallet
splitPaymentsJson        String?  // JSON: [{method, amount, reference}]
exchangeCreditApplied    Float    @default(0)
exchangeId               String?  // FK to ElecExchange (if an exchange was applied)
loyaltyEarned            Int      @default(0)
eInvoiceData             String?  // JSON: {irn, ackNo, ackDate, signedQrCode}
eWayBillNo               String?
universalInvoiceId       String?  // FK to UniversalInvoice (synced invoice)
createdBy                String?  // ai_whatsapp|ai_instagram|ai_website|front_desk|owner|voice
// relations
amcContract              ElecAmcContract? @relation(fields: [amcContractId], references: [id], onDelete: SetNull)
emiScheme                ElecEmiScheme?  @relation(fields: [emiSchemeId], references: [id], onDelete: SetNull)
exchange                 ElecExchange?   @relation(fields: [exchangeId], references: [id], onDelete: SetNull)
branch                   ElecBranch?     @relation(fields: [branchId], references: [id], onDelete: SetNull)
universalInvoice         UniversalInvoice? @relation(fields: [universalInvoiceId], references: [id], onDelete: SetNull)
installs                 ElecInstallBooking[]
serials                  ElecSerial[]
serviceRequests          ElecServiceRequest[]
@@index([branchId])
@@index([extendedWarrantyExpiry])
@@index([amcExpiryDate])
@@index([salespersonId])
```

Append fields to `ElecServiceRequest` (after existing `updatedAt`):

```prisma
// ─── Electronics Phase 1: service request enrichment (additive) ───────────────
issueCategory      String?  // not-cooling|not-spinning|display-not-working|broken-glass|
                             //   remote-issue|noise|leakage|heating|battery|camera|other
priority          String   @default("normal") // low|normal|high|urgent — already exists
slaResponseTimeMins Int    @default(240) // 4h default
slaResolutionTimeMins Int  @default(1440) // 24h default
slaDeadline       DateTime?
slaBreached       Boolean  @default(false)
technicianId      String?  // FK to ElecTechnician (replaces assignedTech string)
visitCount        Int      @default(0)
lastVisitAt       DateTime?
customerRating    Int?     // 1-5
customerFeedback  String?
isWarrantyClaim   Boolean  @default(false)
isAmcService      Boolean  @default(false)
isBrandServiceCenter Boolean @default(false)
brandServiceTicketNo String? // brand-registered ticket number (Phase 3)
partsUsedJson     String?  // JSON: [{partName, qty, price}]
labourCharges     Float?
travelCharges     Float?
totalCost         Float?
invoiceId         String?  // FK to UniversalInvoice (if service invoiced)
@@index([technicianId])
@@index([slaDeadline])
@@index([isWarrantyClaim])
@@index([isAmcService])
// relation
technician        ElecTechnician? @relation(fields: [technicianId], references: [id], onDelete: SetNull)
assignments      ElecServiceAssignment[]
visits           ElecServiceVisit[]
```

### 1.2 New Prisma models (append at end of schema.prisma)

```prisma
// ─── Electronics Phase 1: Serial + Warranty + Service ─────────────────────────

// Serial / IMEI tracking — one row per physical unit. Each ElecProduct has many
// ElecSerial (one per stock unit). Mobiles have IMEI1 + IMEI2 (dual SIM).
// Status flow: in_stock → sold → (returned|exchanged|scrapped).
// Theft/blacklist: status=blacklisted prevents resale.
model ElecSerial {
  id            String    @id @default(cuid())
  tenantId      String
  productId     String
  saleId        String?   // FK to ElecSale — null if still in stock
  serialNumber  String    // serial number printed on unit + warranty card
  imei1         String?   // primary IMEI (mobiles only — 15 digits)
  imei2         String?   // secondary IMEI (dual-SIM mobiles)
  barcode       String?   // barcode on carton (for fast stock verification)
  batchNo       String?   // inherits from ElecProduct.batchNo (override-able)
  status        String    @default("in_stock")
                          // in_stock|sold|returned|exchanged|scrapped|blacklisted
  condition     String    @default("new") // new|refurbished|demo|damaged
  receivedAt    DateTime  @default(now()) // when this unit was received
  receivedFrom  String?   // supplierId OR branchId (for transfers)
  receivedPoId  String?   // FK to PurchaseOrder (for traceability)
  soldAt        DateTime?
  scrappedAt    DateTime?
  scrapReason   String?   // damage|warranty_claim_resolved|recall
  warrantyCardId String?  // FK to ElecWarrantyCard (linked when sold + card uploaded)
  notes         String?
  createdAt     DateTime  @default(now())
  updatedAt     DateTime  @updatedAt
  product       ElecProduct  @relation(fields: [productId], references: [id], onDelete: Cascade)
  sale          ElecSale?    @relation(fields: [saleId], references: [id], onDelete: SetNull)
  warrantyCard  ElecWarrantyCard? @relation(fields: [warrantyCardId], references: [id], onDelete: SetNull)
  tenant        Tenant       @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@unique([tenantId, serialNumber])
  @@unique([tenantId, imei1])
  @@index([tenantId, productId])
  @@index([status])
  @@index([batchNo])
  @@index([receivedAt])
}

// Warranty card OCR record — created when owner uploads a warranty card image
// for a sold unit (or for a service request). Z.AI VLM extracts structured fields.
// In Phase 1 we store the card + raw extracted text; Phase 2 wires VLM extraction.
model ElecWarrantyCard {
  id                String   @id @default(cuid())
  tenantId          String
  saleId            String?  // FK to ElecSale (nullable if card uploaded before sale is linked)
  serialId          String?  // FK to ElecSerial
  productId         String?  // FK to ElecProduct (denormalized for fast lookup)
  customerPhone     String?  // captured at OCR if visible on card
  customerName      String?
  imageUrl          String   // S3 / cloud storage URL of the card image
  // OCR-extracted structured fields (Phase 1: manual entry; Phase 2: VLM auto-fill)
  ocrRawText        String?  // raw text from VLM (multi-line)
  brand             String?
  model             String?
  serialNumber      String?  // as printed on card
  warrantyStartDate DateTime?
  warrantyEndDate   DateTime?
  warrantyMonths    Int?
  terms             String?  // terms & conditions (full text)
  exclusions        String?  // JSON array of exclusions
  inclusions        String?  // JSON array of inclusions
  provider          String?  // Onsitego|GoWarranty|Manufacturer|Dealer-Direct
  ocrConfidence     Float?   // 0.0-1.0 (Phase 2)
  ocrProcessedAt    DateTime?
  uploadedBy        String?  // userId
  // Relations
  product           ElecProduct? @relation(fields: [productId], references: [id], onDelete: SetNull)
  sale              ElecSale?    @relation(fields: [saleId], references: [id], onDelete: SetNull)
  serial            ElecSerial?  @relation(fields: [serialId], references: [id], onDelete: SetNull)
  tenant            Tenant       @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, saleId])
  @@index([tenantId, customerPhone])
  @@index([serialNumber])
}

// Technician management — one row per technician per tenant. Multi-speciality
// (AC + refrigerator + washing machine). Multi-zone. Availability calendar.
model ElecTechnician {
  id                  String   @id @default(cuid())
  tenantId            String
  name                String
  phone               String
  email               String?
  specialities        String   // JSON array: ["AC","refrigerator","washing-machine","TV","mobile","laptop","audio"]
  zones               String   // JSON array: ["north-delhi","east-delhi","central-delhi","gurgaon"]
  rating              Float    @default(4.0) // 1.0-5.0 (avg of customer ratings on completed jobs)
  ratingCount         Int      @default(0)
  totalJobsCompleted  Int      @default(0)
  totalJobsOpen       Int      @default(0)
  weeklyOffDays       String   // JSON array: ["sunday"] (default — overrides per-technician)
  leavesJson          String?  // JSON: [{date, reason, approvedBy}] — planned leaves
  workingHoursStart   String   @default("09:00") // "HH:MM" 24-hour
  workingHoursEnd     String   @default("18:00")
  avgResponseMins     Int      @default(240)   // avg time-to-arrive (mins)
  avgResolutionMins   Int      @default(1440)  // avg time-to-resolve (mins)
  isActive            Boolean  @default(true)
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
  tenant              Tenant                @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  serviceRequests     ElecServiceRequest[]
  assignments         ElecServiceAssignment[]
  installs            ElecInstallBooking[]
  @@index([tenantId, isActive])
  @@index([rating])
}

// Service assignment — audit trail of technician assignments to a service request
// (one request can have multiple assignments over its lifecycle — original, reassign,
// follow-up). Used for SLA tracking + technician productivity reporting.
model ElecServiceAssignment {
  id              String   @id @default(cuid())
  tenantId        String
  serviceRequestId String
  technicianId    String
  assignedBy      String?   // userId (or "ai-auto" for AI routing in Phase 2)
  assignedAt     DateTime  @default(now())
  acceptedAt     DateTime?  // technician accepts via mobile app
  arrivedAt      DateTime?  // technician marks arrived
  completedAt    DateTime?  // technician marks completed
  status         String    @default("assigned")  // assigned|accepted|arrived|completed|reassigned|cancelled
  reassignedFrom String?   // FK to previous ElecServiceAssignment (if reassignment)
  notes          String?
  // SLA tracking
  slaDeadline    DateTime?
  slaBreached    Boolean  @default(false)
  tenant         Tenant                @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  serviceRequest ElecServiceRequest    @relation(fields: [serviceRequestId], references: [id], onDelete: Cascade)
  technician     ElecTechnician        @relation(fields: [technicianId], references: [id], onDelete: Cascade)
  visit          ElecServiceVisit?
  @@index([tenantId, technicianId, assignedAt])
  @@index([status])
}

// Service visit — physical visit by technician to customer. One assignment can
// have multiple visits (e.g. first visit for diagnosis, second visit with parts).
model ElecServiceVisit {
  id              String   @id @default(cuid())
  tenantId        String
  serviceRequestId String
  assignmentId    String   @unique
  visitNumber     Int      @default(1)
  scheduledAt     DateTime
  arrivedAt       DateTime?
  startedAt       DateTime?
  completedAt     DateTime?
  diagnosisText   String?  // technician's diagnosis
  partsUsedJson   String?  // JSON: [{partName, qty, price}]
  labourCharges   Float?
  travelCharges   Float?
  totalCost       Float?
  photosJson      String?  // JSON array of image URLs (work photos)
  customerSignatureUrl String?  // captured at completion
  customerRating  Int?     // 1-5
  customerFeedback String?
  status          String   @default("scheduled")  // scheduled|arrived|in_progress|completed|cancelled|no_show
  notes           String?
  tenant          Tenant              @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  serviceRequest  ElecServiceRequest  @relation(fields: [serviceRequestId], references: [id], onDelete: Cascade)
  assignment      ElecServiceAssignment @relation(fields: [assignmentId], references: [id], onDelete: Cascade)
  @@index([tenantId, serviceRequestId])
  @@index([scheduledAt])
  @@index([status])
}

// Installation booking — for large appliances (AC, refrigerator, washing machine,
// TV ≥ 55"). Booked at point of sale; assigned to technician; completed at install.
model ElecInstallBooking {
  id              String   @id @default(cuid())
  tenantId        String
  saleId          String   // FK to ElecSale
  productId       String   // FK to ElecProduct (the unit being installed)
  serialId        String?  // FK to ElecSerial (specific unit)
  customerName    String
  customerPhone   String
  customerAddress String
  customerZone    String?
  preferredDate   DateTime
  preferredSlot   String   // "10-12 AM" | "12-2 PM" | "2-4 PM" | "4-6 PM"
  assignedTechnicianId String?
  scheduledAt     DateTime? // exact scheduled time (computed from preferredDate + slot)
  arrivedAt       DateTime?
  completedAt     DateTime?
  status          String   @default("requested")  // requested|confirmed|in_progress|completed|cancelled|rescheduled
  confirmationCode String   @unique  // 6-char alphanumeric — customer WhatsApp link
  installPhotosJson String?  // JSON array of post-install photo URLs
  customerRating  Int?
  customerFeedback String?
  notes           String?
  tenant          Tenant        @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  sale            ElecSale      @relation(fields: [saleId], references: [id], onDelete: Cascade)
  product         ElecProduct   @relation(fields: [productId], references: [id], onDelete: Cascade)
  serial          ElecSerial?   @relation(fields: [serialId], references: [id], onDelete: SetNull)
  technician      ElecTechnician? @relation(fields: [assignedTechnicianId], references: [id], onDelete: SetNull)
  @@index([tenantId, status])
  @@index([scheduledAt])
  @@index([customerPhone])
}

// Exchange / buyback — old product valuation + trade-in. Customer uploads photos;
// (Phase 1 manual valuation; Phase 2 AI valuation via VLM).
model ElecExchange {
  id              String   @id @default(cuid())
  tenantId        String
  customerPhone   String
  customerName    String?
  oldProductBrand String
  oldProductModel String
  oldProductCategory String // Mobile|TV|AC|Refrigerator|Laptop|WashingMachine|...
  oldProductAgeYears Float?
  oldProductCondition String @default("good") // excellent|good|fair|poor|not_working
  oldProductImageUrls String? // JSON array — customer photos
  oldProductSpecsJson String? // JSON: customer-described specs (screen size, capacity, RAM, etc.)
  valuationAmount Float?   // dealer's valuation (Phase 1 manual; Phase 2 AI)
  valuationBy     String?  // userId (or "ai-vlm" for Phase 2)
  valuationAt     DateTime?
  newProductId    String?   // FK to ElecProduct (the new product being bought)
  newSaleId       String?   // FK to ElecSale (after sale)
  tradeInDiscount Float?   // applied to new product
  status          String   @default("requested")  // requested|valued|accepted|rejected|exchanged|expired
  notes           String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant       @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  newProduct      ElecProduct? @relation("ExchangeOldProduct", fields: [newProductId], references: [id], onDelete: SetNull)
  sale            ElecSale?    @relation(fields: [newSaleId], references: [id], onDelete: SetNull)
  @@index([tenantId, status])
  @@index([customerPhone])
}

// AMC (Annual Maintenance Contract) — for large appliances. Customer pays ₹2,500-5,000
// for 1-year AMC covering 2 service visits + parts. Renewal reminder 30 days before expiry.
model ElecAmcContract {
  id              String   @id @default(cuid())
  tenantId        String
  saleId          String?   // FK to ElecSale (if AMC bought with sale) — optional (AMC can be standalone)
  customerName    String
  customerPhone   String
  customerAddress String?
  customerZone    String?
  productId       String?   // FK to ElecProduct (covered product)
  serialId        String?   // FK to ElecSerial (specific unit covered)
  serialNumber    String?
  contractNo      String   @unique // AMC/2025-26/0001 (sequential per tenant)
  contractType    String   @default("standard") // standard|premium|comprehensive
  contractPrice   Float    @default(0)
  contractStartDate DateTime
  contractEndDate DateTime  // 1 year after start (typically)
  contractMonths  Int      @default(12)
  serviceVisitsIncluded Int @default(2)  // free service visits per year
  serviceVisitsUsed Int    @default(0)
  partsCovered    String?  // JSON array: ["compressor","pcb","sensor","fan_motor","gas_charging"]
  labourCovered   Boolean  @default(true)
  gasChargingCovered Boolean @default(false)  // ACs
  status          String   @default("active")  // active|expired|cancelled|renewed
  renewedFromId   String?  // FK to previous AMC (if renewal)
  renewalNudgeSentAt DateTime?
  autoRenewEnabled Boolean @default(false)
  notes           String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant       @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  sale            ElecSale?    @relation(fields: [saleId], references: [id], onDelete: SetNull)
  product         ElecProduct? @relation(fields: [productId], references: [id], onDelete: SetNull)
  @@index([tenantId, status])
  @@index([customerPhone])
  @@index([contractEndDate])
}

// Multi-branch — main shop + godown + branch. Each branch has its own stock + invoices.
// Reuse existing Godown from kirana if exists — else use this model.
model ElecBranch {
  id              String   @id @default(cuid())
  tenantId        String
  branchCode      String   // BR-001
  name            String   // "Pune Main Shop", "Pune Godown"
  branchType      String   @default("main") // main|godown|branch|warehouse
  address         String?
  state           String?
  gstin           String?  // state-specific GSTIN
  contactPerson   String?
  contactPhone    String?
  isActive        Boolean  @default(true)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  sales           ElecSale[]
  @@unique([tenantId, branchCode])
  @@index([tenantId])
  @@index([branchType])
}

// EMI scheme — Bajaj Finserv, HDFC, TVS Credit, IDFC First, etc. (Phase 1: manual
// entry of rate + tenure; Phase 3: live partner API for pre-approved offers).
model ElecEmiScheme {
  id              String   @id @default(cuid())
  tenantId        String
  partnerName     String   // Bajaj Finserv|HDFC|TVS Credit|IDFC First|ZestMoney-deprecated
  partnerCode    String   // BAJAJ|HDFC|TVS|IDFC|ZEST
  schemeName      String   // "Bajaj No-Cost EMI 12 months"
  isNoCostEmi     Boolean  @default(false)  // true = no interest to customer
  interestRatePct Float?   // for non-no-cost (e.g. 12% reducing, 14% flat)
  tenuresJson     String   // JSON: [3,6,9,12,18,24,36]
  minAmount       Float    @default(0)
  maxAmount       Float    @default(1000000)  // up to ₹10L
  processingFeePct Float?  // 0-2%
  processingFeeFlat Float?
  downPaymentPct  Float    @default(0)
  effectiveFrom   DateTime
  effectiveUntil  DateTime?
  partnerMerchantId String? // merchant ID at the partner (for API in Phase 3)
  isActive        Boolean  @default(true)
  notes           String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  sales           ElecSale[]
  @@index([tenantId, partnerCode])
  @@index([isActive, effectiveFrom, effectiveUntil])
}

// Reuse UniversalInvoice for actual GST billing. Each ElecSale creates a UniversalInvoice
// (kind="invoice") with the ElecSale linked via ElecSale.universalInvoiceId.
// UniversalInvoice items (UniversalInvoiceItem) reference the product via itemId + name.
// No new models — just wire the linkage in the lib + API.
```

### 1.3 Lib file specs (under `src/lib/elec-erp/`)

**1.3.1 `serial-service.ts` (~250 LOC)** — Serial/IMEI tracking.
- `addSerial(tenantId, input: { productId, serialNumber, imei1?, imei2?, barcode?, batchNo?, condition?, receivedFrom?, receivedPoId? })` → upserts `ElecSerial` (validates serialNumber + imei1 unique per tenant). Sets status=in_stock, receivedAt=now. Updates ElecProduct.stockQuantity +1 (via StockMovement).
- `bulkAddSerials(tenantId, productId, serials[])` → for batch import (e.g. receive 50 units of same product). One StockMovement of type=PURCHASE with qty=50.
- `getSerialByNumber(tenantId, serialNumber)` → `ElecSerial | null` (with product + sale + warrantyCard).
- `getSerialByImei(tenantId, imei)` → returns ElecSerial (mobiles lookup).
- `listSerials(tenantId, filter: { productId?, status?, batchNo?, receivedFrom?, dateRange?, page, pageSize })` → paginated list with stock-on-hand count.
- `markSold(tenantId, serialId, saleId)` → sets status=sold, soldAt=now, links saleId. Validated against sale.product.id.
- `markReturned(tenantId, serialId, reason)` → sets status=returned, removes saleId link, decrements ElecProduct.stockQuantity? — no, return goes back to stock so increments stock + creates StockMovement of type=RETURN.
- `markScrapped(tenantId, serialId, reason)` → sets status=scrapped, scrappedAt=now. Decrements stock.
- `markBlacklisted(tenantId, serialId, reason)` → sets status=blacklisted. Prevents resale (block at POS via validation hook).
- `checkTheft(tenantId, imei)` → checks against blacklist; if found, returns `{ blacklisted: true, reason, lastSeen }`.
- `recallCheck(tenantId, batchNo?)` → returns all serials in a recalled batch; updates `ElecProduct.recallAlert` if any unit returned.

**1.3.2 `warranty-card-service.ts` (~300 LOC)** — Warranty card upload + structured storage.
- `uploadWarrantyCard(tenantId, input: { saleId?, serialId?, productId?, customerPhone?, customerName?, imageUrl, uploadedBy })` → creates `ElecWarrantyCard` with ocrProcessedAt=null. Returns the card.
- `getWarrantyCardBySale(tenantId, saleId)` → `ElecWarrantyCard | null`
- `getWarrantyCardBySerial(tenantId, serialNumber)` → `ElecWarrantyCard | null`
- `getWarrantyCards(tenantId, filter: { saleId?, serialNumber?, customerPhone?, provider?, dateRange?, page, pageSize })` → paginated list.
- `updateWarrantyCardFields(tenantId, cardId, patch)` → manual update of extracted fields (used by owner when VLM extraction in Phase 2 misses a field).
- `linkWarrantyCardToSale(tenantId, cardId, saleId)` → links an unlinked warranty card to a sale (e.g. customer uploads card after sale).
- `getWarrantyStatus(tenantId, saleId)` → computes today's warranty status: `{ isUnderWarranty, daysLeft, expiresOn, warrantyProvider, extendedWarranty? amcContract? }` — used by chatbot + dashboard.
- `getWarrantyStatusByPhone(tenantId, customerPhone)` → array of warranty statuses for all ElecSales of this customer (the killer "my warranty?" lookup).
- `getWarrantyStatusBySerial(tenantId, serialNumber)` → single warranty status.
- `getWarrantyStatusByInvoice(tenantId, invoiceNumber)` → single warranty status.
- (Phase 2 will wire `runOcrExtraction(cardId)` using Z.AI VLM; Phase 1 leaves ocrProcessedAt=null + raw fields empty.)

**1.3.3 `technician-service.ts` (~200 LOC)** — Technician CRUD + availability.
- `createTechnician(tenantId, input: { name, phone, email?, specialities[], zones[], weeklyOffDays?, workingHoursStart?, workingHoursEnd? })` → `ElecTechnician`
- `getTechnicians(tenantId, filter: { speciality?, zone?, isActive?, page, pageSize })` → paginated
- `getTechnician(tenantId, technicianId)` → detail
- `updateTechnician(tenantId, technicianId, patch)` → updates allowed fields
- `deactivateTechnician(tenantId, technicianId)` → sets isActive=false. Refuses if has open assignments (return 422 with explanation).
- `addLeave(tenantId, technicianId, input: { date, reason })` → appends to leavesJson
- `getAvailability(tenantId, technicianId, dateRange)` → returns availability calendar: for each day, `{ date, workingHours, isOnLeave, bookedSlots[], freeSlots[] }`. Free slots are computed from ElecServiceAssignment + ElecInstallBooking + leaves.
- `findAvailableTechnician(tenantId, input: { speciality, zone, preferredDate, preferredSlot })` → returns sorted list of available technicians by (speciality match × zone match × rating × free slot). Used by service routing (Phase 1: manual assignment; Phase 2: AI auto-routing).
- `updateRating(tenantId, technicianId, newRating)` → recomputes avg rating + increments ratingCount.
- `getTechnicianProductivity(tenantId, technicianId, dateRange)` → returns productivity: `{ jobsCompleted, jobsOpen, avgResponseMins, avgResolutionMins, slaBreachedCount, ratingAvg, ratingCount }`.

**1.3.4 `install-service.ts` (~180 LOC)** — Installation scheduling.
- `createInstallBooking(tenantId, input: { saleId, productId, serialId?, customerName, customerPhone, customerAddress, customerZone?, preferredDate, preferredSlot })` → creates ElecInstallBooking with status=requested, generates confirmationCode (6-char alphanumeric), updates ElecSale.installationStatus=scheduled, sends WhatsApp confirmation to customer. Returns booking.
- `getInstallBookings(tenantId, filter: { status?, technicianId?, dateRange?, customerPhone?, page, pageSize })` → paginated
- `getInstallBooking(tenantId, bookingId)` → detail with sale + product + serial + technician
- `getInstallByConfirmationCode(code)` → for customer WhatsApp link / QR scan.
- `assignTechnician(tenantId, bookingId, technicianId)` → sets assignedTechnicianId, status=confirmed, scheduledAt=preferredDate+slot, sends ETA WhatsApp to customer.
- `confirmScheduled(tenantId, bookingId)` → status=confirmed (no technician assigned yet, just date+slot locked).
- `markInProgress(tenantId, bookingId, arrivedAt)` → status=in_progress
- `markCompleted(tenantId, bookingId, input: { installPhotosJson?, customerRating?, customerFeedback? })` → status=completed, completedAt=now, updates ElecSale.installationStatus=completed, sends review-request WhatsApp 24h later (queued).
- `reschedule(tenantId, bookingId, newDate, newSlot)` → updates preferredDate + preferredSlot, sends reschedule WhatsApp.
- `cancel(tenantId, bookingId, reason)` → status=cancelled, updates ElecSale.installationStatus=failed.

**1.3.5 `exchange-service.ts` (~200 LOC)** — Exchange/buyback workflow.
- `createExchange(tenantId, input: { customerPhone, customerName?, oldProductBrand, oldProductModel, oldProductCategory, oldProductAgeYears?, oldProductCondition, oldProductImageUrls?, oldProductSpecsJson?, newProductId? })` → creates ElecExchange with status=requested. Returns exchange.
- `getExchanges(tenantId, filter: { status?, customerPhone?, dateRange?, page, pageSize })` → paginated
- `getExchange(tenantId, exchangeId)` → detail
- `valueExchange(tenantId, exchangeId, input: { valuationAmount, valuationBy, notes? })` → sets valuationAmount + valuationAt + status=valued. Sends WhatsApp valuation to customer.
- `acceptExchange(tenantId, exchangeId, newProductId?)` → sets status=accepted; computes tradeInDiscount = valuationAmount (applied to new product). Returns updated exchange.
- `rejectExchange(tenantId, exchangeId, reason)` → status=rejected, logs reason.
- `completeExchange(tenantId, exchangeId, saleId)` → sets status=exchanged, links newSaleId. The old product is added to a `scrap/recycle` queue (Phase 3: e-waste log).
- `expireOldExchanges(tenantId, olderThanDays=7)` → marks requests older than N days as expired.

**1.3.6 `amc-service.ts` (~250 LOC)** — AMC contract management.
- `createAmcContract(tenantId, input: { saleId?, customerName, customerPhone, customerAddress?, customerZone?, productId?, serialId?, serialNumber?, contractType, contractPrice, contractStartDate, contractMonths=12, serviceVisitsIncluded=2, partsCovered[], labourCovered=true, gasChargingCovered=false, notes? })` → generates contractNo (AMC/{fy}/{seq}), creates ElecAmcContract, links to sale if provided. Returns contract.
- `getAmcContracts(tenantId, filter: { status?, customerPhone?, expiryRange?, page, pageSize })` → paginated
- `getAmcContract(tenantId, contractId)` → detail
- `getAmcBySale(tenantId, saleId)` → contract linked to sale (or null)
- `getAmcByCustomerPhone(tenantId, customerPhone)` → array
- `getAmcBySerial(tenantId, serialNumber)` → contract (or null) — for service request warranty check ("is this an AMC service?")
- `renewAmc(tenantId, contractId, input: { newPrice?, newMonths?, newStartDate? })` → creates a new contract linked via renewedFromId; expires the old contract; sets status=renewed on old. Returns new contract.
- `recordServiceVisit(tenantId, contractId, input: { visitDate, technicianId, notes? })` → increments serviceVisitsUsed; if visitsUsed >= included → alerts "AMC service visit limit reached — additional visits chargeable".
- `expireOldAmcs(tenantId)` → for all contracts with contractEndDate < now + status=active → status=expired. Sends expiry notification.
- `getAmcRenewalsDue(tenantId, daysBeforeExpiry=30)` → returns contracts expiring in next N days — used by Phase 2 renewal nudge.
- `getAmcStats(tenantId, dateRange?)` → returns `{ totalActive, totalRevenue, totalExpiring30Days, totalExpiring7Days, totalLapsed }`.

**1.3.7 `emi-service.ts` (~220 LOC)** — EMI scheme management + EMI calculator (Phase 1 manual rates; Phase 3 live partner API).
- `createEmiScheme(tenantId, input)` → creates ElecEmiScheme
- `getEmiSchemes(tenantId, filter: { partnerCode?, isActive?, page, pageSize })` → paginated
- `getActiveEmiScheme(tenantId, partnerCode, amount)` → returns the active scheme for given partner + amount (matches minAmount/maxAmount + tenures).
- `calculateEmi(tenantId, input: { amount, partnerCode, tenureMonths, isNoCostEmi? })` → returns `{ monthlyEmi, totalPayable, totalInterest, processingFee, downPayment, effectiveInterestRatePct, breakdownJson }`. Uses reducing-balance formula: `EMI = P × r × (1+r)^n / ((1+r)^n - 1)`. For no-cost EMI: principal = amount; interest = 0; but processing fee may apply. Returns breakdown.
- `compareEmi(tenantId, amount, partnerCodes[])` → returns side-by-side comparison for 12/24/36 months across all given partners. Used by salesperson at counter.
- `getEmiSchemesForProduct(tenantId, productId)` → returns all schemes applicable to the product's price range.
- `applyEmi(tenantId, saleId, input: { schemeId, tenureMonths, downPayment, emiAmountMonthly, processingFee, partnerReferenceNo? })` → links ElecSale.emiSchemeId + emiAmountMonthly + emiTenureMonths. Generates payment schedule JSON. (Phase 3: also calls partner API to register the EMI; Phase 1 just records.)

**1.3.8 `gst-billing-service.ts` (~150 LOC)** — Wraps kirana-gst for electronics-specific HSN routing + e-invoice + e-way bill.
- `createSaleInvoice(tenantId, saleId, input: { customerName, customerPhone, customerEmail?, customerGstin?, customerAddress?, customerState?, placeOfSupply?, paymentMethod, splitPayments?, invoiceDate?, dueDate?, notes? })` → creates UniversalInvoice (kind="invoice") with items derived from ElecSale (qty=1 product). Routes CGST/SGST vs IGST via placeOfSupply. Computes totalTaxable + cgstAmount + sgstAmount + igstAmount + grandTotal. Links ElecSale.universalInvoiceId. Returns invoice.
- `generateEInvoice(tenantId, invoiceId)` → calls kirana-gst e-invoice API; updates UniversalInvoice.eInvoiceData (IRN + QR). For B2B ≥ ₹5cr only (or always for testing).
- `generateEWayBill(tenantId, invoiceId, input: { transporterId, vehicleNo?, transportMode? })` → calls kirana-gst e-way bill API; updates ElecSale.eWayBillNo.
- `getGstForProduct(tenantId, productId)` → returns HSN + GST rate + intra/inter-state split.
- `getGstReport(tenantId, month, fy)` → returns GSTR-1 + GSTR-3B summary for electronics sales only (filter UniversalInvoiceItem by elecProductId — needs a tag).

**1.3.9 `branch-service.ts` (~120 LOC)** — Multi-branch CRUD.
- `createBranch(tenantId, input: { branchCode, name, branchType, address?, state?, gstin?, contactPerson?, contactPhone? })` → ElecBranch (validates branchCode uniqueness per tenant).
- `getBranches(tenantId, branchType?)` → `ElecBranch[]`
- `updateBranch(tenantId, branchId, patch)` → ElecBranch
- `deactivateBranch(tenantId, branchId)` → sets isActive=false. Refuses if has un-reconciled stock or open invoices.
- `transferStock(tenantId, input: { fromBranchId, toBranchId, productId, serialIds[], notes? })` → updates ElecSerial.saleId? no — updates ElecSerial.receivedFrom + adds a StockMovement of type=ADJUSTMENT with referenceId=transfer log. (Phase 2: dedicated StockTransfer model; Phase 1: simple movement log.)

**1.3.10 `reports-service.ts` (~280 LOC)** — Electronics-specific reports.
- `getOwnerDashboard(tenantId, date?)` → returns `{ todaySales, todayRevenue, todayGrossMargin, todayEmiCount, todayExchangeCount, todayInstallCount, todayServiceRequestsOpen, todayServiceRequestsResolved, todayTechniciansActive, stockValue, lowStockAlerts[], festivalInNext30Days, amcExpiring7Days }`
- `getSalesByBrand(tenantId, dateRange)` → `[{ brand, revenue, units, grossMargin }]`
- `getSalesByCategory(tenantId, dateRange)` → `[{ category, revenue, units, grossMargin }]`
- `getSalesByProduct(tenantId, dateRange, topN=20)` → top N SKUs
- `getStockValuation(tenantId)` → returns total stock value (sum of ElecProduct.costPrice × stockQuantity).
- `getTechnicianProductivity(tenantId, dateRange)` → `[{ technicianId, name, jobsCompleted, avgResponseMins, avgResolutionMins, ratingAvg, slaBreachedCount }]`
- `getServiceTurnaroundTime(tenantId, dateRange)` → `[{ avgResponseMins, avgResolutionMins, slaCompliancePct }]`
- `getAmcStats(tenantId, dateRange)` → AMC revenue + active count + renewal rate + lapse rate.
- `getExchangeStats(tenantId, dateRange)` → exchange conversion rate + avg valuation + trade-in discount applied.
- `getEmiStats(tenantId, dateRange)` → EMI conversion rate + by partner + by tenure.
- `getWarrantyStats(tenantId, dateRange)` → warranty cards uploaded + warranty lookups performed + warranty claims processed.
- `getLowStockAlerts(tenantId)` → list of ElecProduct with stockQuantity < reorderLevel.
- `getFestivalSuggestions(tenantId)` → upcoming festivals (Dhanteras/Diwali/Akshaya Tritiya/Ganesh Chaturthi/etc.) + suggested products to promote (reuse kirana-festivals).

**1.3.11 `customer-crm-service.ts` (~180 LOC)** — Customer 360°.
- `getCustomerProfile(tenantId, customerPhone)` → returns `{ name, phone, totalPurchases, totalSpent, totalServiceRequests, warrantyStatuses[], amcContracts[], exchanges[], loyaltyTier, lifetimeValue }`
- `getCustomerPurchaseHistory(tenantId, customerPhone)` → array of ElecSale with product + warranty + invoice
- `getCustomerServiceHistory(tenantId, customerPhone)` → array of ElecServiceRequest with technician + visits
- `getCustomerLoyalty(tenantId, customerPhone)` → loyalty points + tier (Bronze/Silver/Gold/Platinum by totalSpent thresholds: ₹50K/₹2L/₹5L/₹10L).
- `recordReview(tenantId, customerPhone, productId, rating, feedback)` → records a customer review (Phase 2: ElecReview model; Phase 1: store on CustomerLedgerEntry.description? — actually we'll add a simple ElecReview in Phase 2)
- `getTopCustomers(tenantId, topN=20)` → by lifetimeValue
- `getCustomersByTier(tenantId, tier)` → list

**1.3.12 `audit-log.ts` (~80 LOC)** — Reuse kirana-audit-log pattern. Audit trail for all electronics operations (sale created, warranty card uploaded, service assigned, AMC renewed, etc.).

**1.3.13 `voice-bill-bridge.ts` (~120 LOC)** — Phase 1 prep: voice-bill-input parser (without ASR call). Used by dashboard "Voice Bill" button.
- `parseVoiceBillCommand(tenantId, text)` → uses Z.AI LLM (chat completion) to parse natural language like "sell one Samsung Galaxy S24 256GB graphite to Rahul Sharma phone 98XXX" → structured `{ productId, quantity, customerName, customerPhone, salespersonId? }`. (Phase 2 wires ASR; Phase 1 has parser.)

**1.3.14 `barcode-helper.ts` (~60 LOC)** — Reuses kirana-barcode for EAN/UPC scanning. Adds IMEI scanning for mobiles (15-digit numeric — different from product barcode).

### 1.4 API route specs (all under `src/app/api/v1/electronics/`)

```
# Serials
POST   /api/v1/electronics/serials                       → addSerial
POST   /api/v1/electronics/serials/bulk                  → bulkAddSerials
GET    /api/v1/electronics/serials                       → list (filter: productId, status, batchNo, dateRange, page, pageSize)
GET    /api/v1/electronics/serials/lookup                → getSerialByNumber (query: serialNumber | imei)
PATCH  /api/v1/electronics/serials/[id]/mark-sold        → markSold (body: saleId)
PATCH  /api/v1/electronics/serials/[id]/mark-returned    → markReturned (body: reason)
PATCH  /api/v1/electronics/serials/[id]/mark-scrapped   → markScrapped (body: reason)
PATCH  /api/v1/electronics/serials/[id]/mark-blacklisted → markBlacklisted (body: reason)
GET    /api/v1/electronics/serials/theft-check          → checkTheft (query: imei)
GET    /api/v1/electronics/serials/recall-check         → recallCheck (query: batchNo)

# Warranty cards
POST   /api/v1/electronics/warranty-cards               → uploadWarrantyCard (multipart: image file + fields)
GET    /api/v1/electronics/warranty-cards               → list (filter: saleId, serialNumber, customerPhone, provider, dateRange, page, pageSize)
GET    /api/v1/electronics/warranty-cards/[id]          → getWarrantyCard
PATCH  /api/v1/electronics/warranty-cards/[id]          → updateWarrantyCardFields
POST   /api/v1/electronics/warranty-cards/[id]/link-sale → linkWarrantyCardToSale (body: saleId)
GET    /api/v1/electronics/warranty-status               → warranty status lookup (query: saleId | customerPhone | serialNumber | invoiceNumber)

# Technicians
GET    /api/v1/electronics/technicians                  → list (filter: speciality, zone, isActive, page, pageSize)
POST   /api/v1/electronics/technicians                  → createTechnician
GET    /api/v1/electronics/technicians/[id]              → getTechnician
PATCH  /api/v1/electronics/technicians/[id]              → updateTechnician
DELETE /api/v1/electronics/technicians/[id]              → deactivateTechnician
POST   /api/v1/electronics/technicians/[id]/leaves       → addLeave
GET    /api/v1/electronics/technicians/[id]/availability → getAvailability (query: startDate, endDate)
GET    /api/v1/electronics/technicians/find-available    → findAvailableTechnician (query: speciality, zone, date, slot)
GET    /api/v1/electronics/technicians/[id]/productivity → getTechnicianProductivity (query: dateRange)

# Service assignments + visits
POST   /api/v1/electronics/service-requests/[id]/assign → assignTechnician (body: technicianId)
POST   /api/v1/electronics/service-requests/[id]/reassign → reassign (body: newTechnicianId, reason)
GET    /api/v1/electronics/service-requests/[id]/assignments → list assignments
POST   /api/v1/electronics/service-assignments/[id]/accept → technician accepts (mobile app)
POST   /api/v1/electronics/service-assignments/[id]/arrive → technician marks arrived
POST   /api/v1/electronics/service-assignments/[id]/complete → technician marks completed (body: partsUsed, labour, photos, customerRating)
POST   /api/v1/electronics/service-visits               → scheduleVisit (body: assignmentId, scheduledAt)
PATCH  /api/v1/electronics/service-visits/[id]           → updateVisit (arrivedAt, startedAt, completedAt, diagnosis, photos, signature)
GET    /api/v1/electronics/service-requests/[id]/visits  → list visits

# Extend existing /api/v1/electronics/service-requests with new fields (no new route — extend)
# PATCH  /api/v1/electronics/service-requests/[id] now accepts: issueCategory, slaResponseTimeMins, slaResolutionTimeMins, isWarrantyClaim, isAmcService, partsUsedJson, labourCharges, travelCharges, totalCost, invoiceId

# Installation bookings
POST   /api/v1/electronics/install-bookings              → createInstallBooking (body: saleId, productId, serialId?, customerName, customerPhone, customerAddress, customerZone?, preferredDate, preferredSlot)
GET    /api/v1/electronics/install-bookings               → list (filter: status, technicianId, dateRange, customerPhone, page, pageSize)
GET    /api/v1/electronics/install-bookings/[id]          → getInstallBooking
GET    /api/v1/electronics/install-bookings/lookup        → getInstallByConfirmationCode (query: code)
POST   /api/v1/electronics/install-bookings/[id]/assign   → assignTechnician (body: technicianId)
POST   /api/v1/electronics/install-bookings/[id]/confirm  → confirmScheduled
POST   /api/v1/electronics/install-bookings/[id]/start    → markInProgress (body: arrivedAt)
POST   /api/v1/electronics/install-bookings/[id]/complete → markCompleted (body: installPhotosJson, customerRating, customerFeedback)
POST   /api/v1/electronics/install-bookings/[id]/reschedule → reschedule (body: newDate, newSlot)
POST   /api/v1/electronics/install-bookings/[id]/cancel   → cancel (body: reason)

# Exchanges
POST   /api/v1/electronics/exchanges                     → createExchange
GET    /api/v1/electronics/exchanges                      → list (filter: status, customerPhone, dateRange, page, pageSize)
GET    /api/v1/electronics/exchanges/[id]                 → getExchange
POST   /api/v1/electronics/exchanges/[id]/value           → valueExchange (body: valuationAmount, notes)
POST   /api/v1/electronics/exchanges/[id]/accept          → acceptExchange (body: newProductId?)
POST   /api/v1/electronics/exchanges/[id]/reject          → rejectExchange (body: reason)
POST   /api/v1/electronics/exchanges/[id]/complete        → completeExchange (body: saleId)

# AMC contracts
POST   /api/v1/electronics/amc                           → createAmcContract
GET    /api/v1/electronics/amc                            → list (filter: status, customerPhone, expiryRange, page, pageSize)
GET    /api/v1/electronics/amc/[id]                       → getAmcContract
GET    /api/v1/electronics/amc/by-sale                    → getAmcBySale (query: saleId)
GET    /api/v1/electronics/amc/by-customer                → getAmcByCustomerPhone (query: customerPhone)
GET    /api/v1/electronics/amc/by-serial                  → getAmcBySerial (query: serialNumber)
POST   /api/v1/electronics/amc/[id]/renew                → renewAmc (body: newPrice?, newMonths?, newStartDate?)
POST   /api/v1/electronics/amc/[id]/service-visit         → recordServiceVisit (body: visitDate, technicianId, notes)
GET    /api/v1/electronics/amc/renewals-due               → getAmcRenewalsDue (query: daysBeforeExpiry)
GET    /api/v1/electronics/amc/stats                      → getAmcStats (query: dateRange)

# EMI schemes + calculator
POST   /api/v1/electronics/emi-schemes                    → createEmiScheme
GET    /api/v1/electronics/emi-schemes                    → list (filter: partnerCode, isActive)
GET    /api/v1/electronics/emi-schemes/active             → getActiveEmiScheme (query: partnerCode, amount)
POST   /api/v1/electronics/emi/calculate                 → calculateEmi (body: amount, partnerCode, tenureMonths, isNoCostEmi)
POST   /api/v1/electronics/emi/compare                   → compareEmi (body: amount, partnerCodes[])
GET    /api/v1/electronics/emi/schemes-for-product        → getEmiSchemesForProduct (query: productId)
POST   /api/v1/electronics/emi/apply                     → applyEmi (body: saleId, schemeId, tenureMonths, downPayment, emiAmountMonthly, processingFee, partnerReferenceNo?)

# GST billing (extends /sales with invoice creation)
POST   /api/v1/electronics/sales/[id]/create-invoice     → createSaleInvoice (body: customerGstin?, customerAddress?, customerState?, placeOfSupply?, paymentMethod, splitPayments?)
POST   /api/v1/electronics/sales/[id]/e-invoice          → generateEInvoice
POST   /api/v1/electronics/sales/[id]/e-way-bill          → generateEWayBill (body: transporterId, vehicleNo?, transportMode?)
GET    /api/v1/electronics/gst/product-rate              → getGstForProduct (query: productId)
GET    /api/v1/electronics/gst/report                    → getGstReport (query: month, fy)

# Branches
GET    /api/v1/electronics/branches                       → list (filter: branchType)
POST   /api/v1/electronics/branches                       → createBranch
PATCH  /api/v1/electronics/branches/[id]                 → updateBranch
DELETE /api/v1/electronics/branches/[id]                 → deactivateBranch
POST   /api/v1/electronics/branches/transfer-stock       → transferStock (body: fromBranchId, toBranchId, productId, serialIds[], notes?)

# Reports (extends /dashboard)
GET    /api/v1/electronics/dashboard                     → already exists; extend response with new fields (amcExpiring7Days, todayInstallCount, todayEmiCount)
GET    /api/v1/electronics/reports/sales-by-brand         → getSalesByBrand (query: dateRange)
GET    /api/v1/electronics/reports/sales-by-category      → getSalesByCategory
GET    /api/v1/electronics/reports/sales-by-product       → getSalesByProduct (query: topN)
GET    /api/v1/electronics/reports/stock-valuation        → getStockValuation
GET    /api/v1/electronics/reports/technician-productivity → getTechnicianProductivity (query: dateRange)
GET    /api/v1/electronics/reports/service-tat            → getServiceTurnaroundTime
GET    /api/v1/electronics/reports/amc-stats              → getAmcStats (query: dateRange)
GET    /api/v1/electronics/reports/exchange-stats         → getExchangeStats (query: dateRange)
GET    /api/v1/electronics/reports/emi-stats              → getEmiStats (query: dateRange)
GET    /api/v1/electronics/reports/warranty-stats         → getWarrantyStats (query: dateRange)
GET    /api/v1/electronics/reports/low-stock              → getLowStockAlerts
GET    /api/v1/electronics/reports/festival-suggestions   → getFestivalSuggestions

# Customer CRM
GET    /api/v1/electronics/customers/[phone]              → getCustomerProfile
GET    /api/v1/electronics/customers/[phone]/purchases    → getCustomerPurchaseHistory
GET    /api/v1/electronics/customers/[phone]/services     → getCustomerServiceHistory
GET    /api/v1/electronics/customers/[phone]/loyalty      → getCustomerLoyalty
GET    /api/v1/electronics/customers/top                  → getTopCustomers (query: topN)
GET    /api/v1/electronics/customers/by-tier              → getCustomersByTier (query: tier)

# Voice bill
POST   /api/v1/electronics/voice-bill/parse              → parseVoiceBillCommand (body: text) — Phase 1: text input only (Phase 2: ASR)

# Barcode (extend /products with barcode lookup if not already present)
GET    /api/v1/electronics/products/by-barcode            → product lookup by barcode/IMEI (query: code)
```

**Total Phase 1: ~55 API routes** (extends existing 8 + adds ~47 new).

### 1.5 Dashboard tab specs (extend existing `electronics-tab.tsx` 1,828 LOC)

Inside the existing `<Tabs>` component, add these sub-tabs (10 new):

1. **Dashboard** (existing — extend response with new fields: todayInstallCount, todayEmiCount, amcExpiring7Days, todayServiceRequestsOpen/Resolved, lowStockAlerts, festivalSuggestions)
2. **Catalog** (existing — extend with specs JSON editor, energy rating filter, brand filter, batch filter)
3. **Serials / IMEI** — table of ElecSerial with filter (productId, status, batchNo, dateReceived). Bulk import (CSV: productId, serialNumber, imei1?, imei2?). Theft-check tool (enter IMEI → blacklisted check). Recall check by batch.
4. **Sales** (existing — extend with EMI fields, exchange credit, branch selector, salesperson filter, payment-mode breakdown)
5. **Warranty** — upload card (drag-drop image), list of warranty cards with extracted fields (Phase 1 manual edit; Phase 2 VLM auto-fill), warranty lookup tool (enter phone/serial/invoice → status display)
6. **Service Requests** (existing — extend with technician assignment, SLA tracker, visit history, parts/labour/travel charges, totalCost computation, warranty claim flag, AMC service flag)
7. **Technicians** — list + create + edit + deactivate + leaves + availability calendar + productivity report per technician
8. **Installations** — calendar view (preferredDate × slot), drag-assign technician, status pipeline, customer ETA display
9. **AMC** — list of contracts, renewals-due alert banner (top), create new contract, record service visit, AMC stats
10. **Exchanges** — list + create (photo upload), value (enter valuationAmount), accept/reject, complete (link sale)
11. **EMI Schemes** — admin (create/edit/expire schemes), calculator (enter amount → 3-tenure quote per partner), compare tool
12. **GST + Reports** — combined: GSTR-1/3B summary (reuse kirana-gst-report), sales-by-brand/category/product charts, technician productivity, service TAT, AMC/exchange/EMI stats, low-stock alerts
13. **Branches** — list + create + deactivate + stock-transfer between branches
14. **Customers** — search by phone → customer 360° profile (purchases + service history + warranty status + AMC + loyalty tier), top customers by LTV, by-tier lists
15. **Voice Bill** (Phase 1 prep) — text input box "sell one Samsung Galaxy S24 256GB graphite to Rahul phone 98XXX" → parse button → preview draft sale → confirm

For sub-tabs exceeding ~400 LOC, split into separate files: `elec-serials-tab.tsx`, `elec-warranty-tab.tsx`, `elec-service-tab.tsx` (existing `electronics-tab.tsx` already has service; just extend), `elec-technicians-tab.tsx`, `elec-installs-tab.tsx`, `elec-amc-tab.tsx`, `elec-exchanges-tab.tsx`, `elec-emi-tab.tsx`, `elec-gst-reports-tab.tsx`, `elec-branches-tab.tsx`, `elec-customers-tab.tsx`, `elec-voice-bill-tab.tsx`. Modify the parent `electronics-tab.tsx` to import these sub-tabs into the existing `<Tabs>`.

### 1.6 Testing requirements (`tests/phase1-elec-erp.test.ts`, ~450 LOC, ≥12 test cases)

```
1. Serial tracking:
   - addSerial with serialNumber="SAM-AC-001" + imei1=null → creates ElecSerial with status=in_stock
   - addSerial with same serialNumber again → throws "Serial number already exists"
   - addSerial with imei1="123456789012345" (15 digits) → ok
   - addSerial with imei1="12345" (5 digits, invalid) → throws "IMEI must be 15 digits"
   - bulkAddSerials with 5 serials for same product → 5 ElecSerial + 1 StockMovement of qty=5
   - markSold on an in_stock serial → status=sold, soldAt=now, saleId linked
   - markSold on a sold serial → throws "Serial already sold"
   - markSold on a blacklisted serial → throws "Cannot sell a blacklisted serial"
   - markReturned on a sold serial → status=returned, saleId unlinked, stock+1, StockMovement type=RETURN
   - markBlacklisted with reason="stolen" → status=blacklisted; subsequent markSold throws
   - checkTheft for blacklisted IMEI → returns { blacklisted: true, reason: "stolen" }
   - recallCheck for batchNo="BATCH-2024-001" (10 serials) → returns 10 serials; sets ElecProduct.recallAlert=true
   ✓

2. Warranty card upload + lookup:
   - uploadWarrantyCard with saleId + imageUrl → creates ElecWarrantyCard with ocrProcessedAt=null
   - getWarrantyCardBySale → returns the card
   - updateWarrantyCardFields with brand="Samsung" + model="1.5 ton Split" + warrantyMonths=12 → updates
   - linkWarrantyCardToSale for an unlinked card → links
   - getWarrantyStatusByPhone for customer with 2 sales (1 under warranty, 1 expired) → returns array with both statuses (isUnderWarranty true + false)
   - getWarrantyStatusBySerial → returns single status
   - getWarrantyStatusByInvoice → returns single status
   ✓

3. Technician management:
   - createTechnician with specialities=["AC","refrigerator"] + zones=["north-delhi","east-delhi"] → ok
   - createTechnician with duplicate phone → throws "Technician phone already exists"
   - getAvailability for technician with 2 assignments on Mon 10-12 AM + 2-4 PM → returns free slots Mon 12-2 PM, 4-6 PM
   - findAvailableTechnician for speciality="AC" + zone="north-delhi" + date=Mon + slot="10-12 AM" → returns sorted list (speciality match × zone match × rating)
   - findAvailableTechnician returns technician on leave → filters out
   - updateRating with newRating=5 for technician with 4.0 avg + 10 ratings → newAvg = (4.0*10 + 5) / 11 = 4.09
   - deactivateTechnician on technician with open assignment → throws "Cannot deactivate technician with open assignments"
   - getTechnicianProductivity returns jobsCompleted, avgResponseMins, slaBreachedCount
   ✓

4. Service request workflow:
   - Create ElecServiceRequest with issueCategory="not-cooling" + priority="high" → slaResolutionTimeMins=1440 (24h for high) → slaDeadline=now+24h
   - assignTechnician → creates ElecServiceAssignment with status=assigned
   - technician accept → status=accepted, acceptedAt=now
   - technician arrive → status=arrived, arrivedAt=now; assignment status=arrived
   - technician complete with partsUsedJson + labourCharges=500 + customerRating=5 → assignment status=completed, completionDate=now, ElecServiceRequest.status=completed, customerRating recorded
   - reassign to new technician → new ElecServiceAssignment with reassignedFrom=oldAssignment.id, old status=reassigned
   - SLA breach: assignment with slaDeadline < now + status != completed → slaBreached=true
   - isWarrantyClaim=true + isAmcService=false → billing: free if under warranty; record warranty claim
   - isAmcService=true + amcContractId → service visit counted against AMC; if visitsUsed >= included → alert "additional chargeable"
   ✓

5. Installation booking:
   - createInstallBooking for AC sale → confirmationCode 6-char generated, status=requested, ElecSale.installationStatus=scheduled
   - getInstallByConfirmationCode → returns booking (for customer WhatsApp link)
   - assignTechnician → status=confirmed, scheduledAt computed from preferredDate+slot
   - markInProgress with arrivedAt=now → status=in_progress
   - markCompleted with installPhotosJson=["url1","url2"] + customerRating=5 → status=completed, ElecSale.installationStatus=completed
   - reschedule to new date+slot → updates preferredDate + preferredSlot, sends reschedule WhatsApp
   - cancel with reason="customer not available" → status=cancelled, ElecSale.installationStatus=failed
   ✓

6. Exchange workflow:
   - createExchange with oldProductBrand="Samsung" + oldProductModel="32 inch LED" + oldProductCondition="good" + newProductId=X → status=requested
   - valueExchange with valuationAmount=3500 + valuationBy="owner" → status=valued, sends WhatsApp valuation
   - acceptExchange with newProductId=X → status=accepted, tradeInDiscount=3500
   - completeExchange with saleId=Y → status=exchanged, links newSaleId
   - rejectExchange with reason="customer didn't accept valuation" → status=rejected
   - expireOldExchanges (7 days) → marks 8-day-old request as expired
   - getExchangeStats returns conversion rate, avg valuation
   ✓

7. AMC contract:
   - createAmcContract with contractPrice=3500 + contractMonths=12 + serviceVisitsIncluded=2 + partsCovered=["compressor","pcb","sensor"] → contractNo="AMC/2025-26/0001"
   - createAmcContract for same tenant → contractNo="AMC/2025-26/0002" (sequential)
   - getAmcBySale returns contract linked to sale
   - getAmcBySerial returns contract for that serial
   - recordServiceVisit on contract → serviceVisitsUsed=1
   - recordServiceVisit again → serviceVisitsUsed=2 (limit reached)
   - recordServiceVisit third time → throws "AMC service visit limit reached — additional chargeable"
   - renewAmc → creates new contract with renewedFromId=old.id; old status=renewed; new status=active
   - expireOldAmcs → contracts with contractEndDate < now → status=expired
   - getAmcRenewalsDue (30 days) → returns contracts expiring in next 30 days
   - getAmcStats returns totalActive, totalRevenue, totalExpiring30Days, totalLapsed
   ✓

8. EMI calculation:
   - createEmiScheme "Bajaj No-Cost EMI 12 months" with isNoCostEmi=true + tenuresJson=[3,6,9,12] → ok
   - createEmiScheme "HDFC EMI 12%" with isNoCostEmi=false + interestRatePct=12 + tenuresJson=[3,6,9,12,18,24] → ok
   - calculateEmi for amount=50000 + partnerCode=BAJAJ + tenureMonths=12 + isNoCostEmi=true → monthlyEmi=4166.67 (no interest), processingFee maybe 0
   - calculateEmi for amount=50000 + partnerCode=HDFC + tenureMonths=12 + interestRatePct=12 (reducing) → monthlyEmi=4442.45 (reducing balance formula)
   - calculateEmi for amount=50000 + partnerCode=HDFC + tenureMonths=24 → monthlyEmi=2357.43 (lower monthly, higher total interest)
   - compareEmi for amount=50000 + partnerCodes=[BAJAJ, HDFC, TVS] for 12 months → returns side-by-side
   - applyEmi to sale → links ElecSale.emiSchemeId + emiAmountMonthly + emiTenureMonths
   ✓

9. GST billing:
   - createSaleInvoice for B2C intra-state sale (Maharashta dealer, MH customer) → CGST + SGST (intra-state, isIntraState=true)
   - createSaleInvoice for B2C inter-state sale (MH dealer, KA customer) → IGST only (inter-state, isIntraState=false)
   - createSaleInvoice for B2B with customerGstin → flags B2B; eligible for e-invoice
   - generateEInvoice for B2B invoice → calls kirana-gst e-invoice API (mock in dev), updates UniversalInvoice.eInvoiceData with {irn, ackNo, ackDate, signedQrCode}
   - generateEWayBill for consignment ≥ ₹50K → calls kirana-gst e-way bill API (mock in dev), updates ElecSale.eWayBillNo
   - getGstForProduct returns HSN + GST rate + intra/inter-state breakdown
   - getGstReport for month + fy → returns GSTR-1 (B2B + B2C) + GSTR-3B summary for electronics sales only
   ✓

10. Branches + transfer:
   - createBranch with branchCode="BR-001" + name="Pune Main" → ok
   - createBranch with same branchCode → throws "branchCode already exists"
   - transferStock from main to godown with 5 serials → updates each serial's receivedFrom=branchId, creates 5 StockMovements of type=ADJUSTMENT with referenceId=transfer log
   - deactivateBranch on branch with open invoices → throws "Cannot deactivate branch with open invoices"
   - deactivateBranch on clean branch → ok
   ✓

11. Reports:
   - getOwnerDashboard with today's data → returns all metrics
   - getSalesByBrand returns Samsung + LG + Voltas breakdown
   - getStockValuation returns total cost × stockQty sum
   - getTechnicianProductivity returns per-technician metrics
   - getAmcStats returns active/total/renewal/lapse rates
   - getLowStockAlerts returns products with stockQuantity < reorderLevel
   - getFestivalSuggestions returns upcoming festivals + suggested products
   ✓

12. Customer CRM:
   - getCustomerProfile for phone with 3 purchases + 2 service requests + 1 AMC → returns full 360° profile
   - getCustomerLoyalty for totalSpent=₹2.5L → tier=Gold (₹2L threshold)
   - getCustomerLoyalty for totalSpent=₹8L → tier=Platinum (₹5L+)
   - getTopCustomers(20) → returns top 20 by lifetimeValue
   - getCustomersByTier("Gold") → returns all Gold-tier customers
   ✓

13. Voice bill parsing:
   - parseVoiceBillCommand "sell one Samsung Galaxy S24 256GB graphite to Rahul Sharma phone 98XXX" → Z.AI LLM parses to { productId: "found-Samsung-S24-256GB-graphite", quantity: 1, customerName: "Rahul Sharma", customerPhone: "98XXX" }
   - parseVoiceBillCommand "sell 2 LG 1.5 ton AC to Priya phone 99XXX" → { productId: "found-LG-1.5-ton-AC", quantity: 2, customerName: "Priya", customerPhone: "99XXX" }
   - parseVoiceBillCommand for unknown product "sell one iPhone 99 Pro" → throws "Product not found — closest match: iPhone 16 Pro. Use that?"
   ✓
```

### 1.7 Acceptance criteria

- [ ] Serial tracking with unique constraint per tenant + IMEI validation (15-digit) + theft/blacklist prevention at POS
- [ ] Warranty card upload + manual field entry + lookup by phone/serial/invoice + warranty status computation (Phase 1 manual; Phase 2 VLM)
- [ ] Technician CRUD with multi-speciality + multi-zone + availability calendar + rating + productivity report
- [ ] Service request workflow with assignment + accept/arrive/complete + SLA tracking + reassignment + parts/labour/travel charges + totalCost computation + warranty/AMC flags
- [ ] Installation booking with confirmationCode + assign technician + mark in-progress/completed + reschedule + cancel + WhatsApp ETA to customer
- [ ] Exchange workflow with photo upload + valuation + accept/reject + complete (link sale) + trade-in discount application
- [ ] AMC contract with auto contractNo generation + service visit tracking + renewal (links to old contract) + expiry automation + renewal-due alerts + stats
- [ ] EMI scheme with no-cost + reducing-balance formula + tenure comparison + partner comparison + apply to sale (Phase 1 manual rate; Phase 3 partner API)
- [ ] GST billing reusing kirana-gst with HSN routing + intra/inter-state split + e-invoice + e-way bill
- [ ] Multi-branch CRUD + stock transfer + refuse-on-open-invoices
- [ ] 12+ reports (sales by brand/category/product, stock valuation, technician productivity, service TAT, AMC/exchange/EMI/warranty stats, low-stock, festival suggestions)
- [ ] Customer 360° profile + loyalty tier + top customers + by-tier
- [ ] Voice bill parser (Phase 1: text input → LLM parse → draft sale)
- [ ] All 13+ test cases pass
- [ ] Lint clean (`bun run lint`)
- [ ] Dev server healthy (`bun run dev`)
- [ ] All 55+ API routes return correct status codes (200/201/400/401/403/404/409/422/500)
- [ ] Existing 1,828-line electronics-tab.tsx still works (additive — no breaking changes to existing sub-tabs)
- [ ] Existing 8 API routes still work (additive extensions only — no breaking changes to existing endpoints)
- [ ] Agent Browser self-verify: open dashboard → electronics tab → each new sub-tab renders, has correct data, no console errors

### 1.8 Estimated LOC for Phase 1: ~5,000

- Schema additions (ElecProduct/ElecSale/ElecServiceRequest additive + 10 new models): ~550
- 14 lib files: ~2,300
- 55+ API routes: ~1,200
- 12 new dashboard sub-tab files: ~750
- Test file: ~450

---

## PHASE 2 — After-Sales + CRM + AI (4-6 weeks, ~5,500 LOC)

**Goal:** Add the **AI killer features** that no competitor has: warranty card OCR via Z.AI VLM, warranty lookup bot, service request auto-routing via Z.AI LLM, product comparison generator, exchange valuation via VLM, EMI calculator with live partner rates preview, extended warranty nudge, AMC renewal nudge, voice billing via Z.AI ASR, festival broadcast via existing AssetPromotion, WhatsApp catalog push, bulk WhatsApp broadcast, customer reviews + loyalty program. Builds on Phase 1's serial + warranty + service + technician + AMC + EMI foundation.

### 2.1 Prisma models (append at end of schema.prisma)

```prisma
// ─── Electronics Phase 2: AI logs + nudges + reviews + loyalty + broadcasts ───

// AI warranty card OCR — log of VLM extraction runs. Tracks confidence + extracted
// fields + diff vs manual entry. Used to retrain prompts + audit AI accuracy.
model ElecAiWarrantyCardOcr {
  id              String   @id @default(cuid())
  tenantId        String
  warrantyCardId  String   // FK to ElecWarrantyCard
  imageUrl        String
  // VLM raw output
  rawText         String?
  extractedJson   String?  // JSON: {brand, model, serialNumber, warrantyStartDate, warrantyEndDate, terms, exclusions, inclusions, provider, customerName, customerPhone}
  confidence      Float?   // 0.0-1.0 (avg of field confidences)
  fieldConfidence String?  // JSON: {brand:0.95, model:0.88, serialNumber:0.92, ...}
  // Diff vs manual entry (if user has corrected)
  manualCorrected Boolean  @default(false)
  correctedFields String?  // JSON: [{field, aiValue, manualValue}]
  modelUsed       String?  // glm-4-flash / glm-4.5v / etc.
  promptVersion   String?
  processingMs    Int?
  processedAt     DateTime @default(now())
  errorMessage    String?
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  warrantyCard    ElecWarrantyCard @relation(fields: [warrantyCardId], references: [id], onDelete: Cascade)
  @@index([tenantId, processedAt])
}

// AI exchange valuation — log of VLM image analysis for old product valuation.
model ElecAiExchangeValuation {
  id              String   @id @default(cuid())
  tenantId        String
  exchangeId      String   // FK to ElecExchange
  imageUrl        String   // primary image analyzed
  // VLM raw output
  rawText         String?
  extractedJson   String?  // JSON: {brand, model, condition, age_estimate, defects[], specs_detected, market_value_estimate, valuation_low, valuation_mid, valuation_high}
  confidence      Float?
  // Dealer's final valuation (overridable)
  finalValuation  Float?
  valuationSource String   @default("ai-vlm") // ai-vlm|manual|hybrid
  modelUsed       String?
  promptVersion   String?
  processingMs    Int?
  processedAt     DateTime @default(now())
  errorMessage    String?
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  exchange        ElecExchange @relation(fields: [exchangeId], references: [id], onDelete: Cascade)
  @@index([tenantId, processedAt])
}

// AI service routing — log of AI technician assignment suggestions.
model ElecAiServiceRouting {
  id              String   @id @default(cuid())
  tenantId        String
  serviceRequestId String
  suggestedTechnicianIds String?  // JSON: [{technicianId, score, reasons[]}] (top 3)
  selectedTechnicianId String?  // which one was actually assigned (or null if owner overrode)
  // AI reasoning (logged)
  reasoningJson   String?  // JSON: {speciality_match:1.0, zone_match:0.8, availability:1.0, rating:4.5, current_load:2, sla_urgency:0.9, composite_score:0.87}
  modelUsed       String?
  promptVersion   String?
  processedAt     DateTime @default(now())
  isAutoApplied   Boolean  @default(false) // true if auto-routed without human review
  errorMessage    String?
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, processedAt])
}

// AI product comparison — log of side-by-side spec comparisons.
model ElecAiProductCompare {
  id              String   @id @default(cuid())
  tenantId        String
  productIds      String   // JSON array: [productId1, productId2] (or 3)
  customerPhone   String?
  conversationId  String?
  comparisonJson  String?  // JSON: {specs_table, recommendation_text, use_case_match}
  modelUsed       String?
  promptVersion   String?
  processedAt     DateTime @default(now())
  errorMessage    String?
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, processedAt])
  @@index([conversationId])
}

// AI substitute recommendation — when out-of-stock, AI recommends equivalent product.
model ElecAiSubstituteRecommend {
  id              String   @id @default(cuid())
  tenantId        String
  originalProductId String
  recommendedProductIds String?  // JSON: [{productId, similarity_score, reasons[]}] (top 3)
  customerPhone   String?
  conversationId  String?
  // AI reasoning
  similarityJson  String?  // JSON: {price_diff_pct, spec_match_pct, brand_alt, category_match}
  modelUsed       String?
  promptVersion   String?
  processedAt     DateTime @default(now())
  errorMessage    String?
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, originalProductId])
}

// Warranty lookup log — every time the bot / dashboard looks up warranty by phone/serial/invoice.
model ElecWarrantyLookupLog {
  id              String   @id @default(cuid())
  tenantId        String
  lookupType      String   // phone|serial|invoice
  lookupValue    String   // the phone/serial/invoice entered
  customerPhone   String?
  resultsCount    Int      @default(0)
  resultsJson    String?  // JSON: [{saleId, productName, isUnderWarranty, daysLeft}]
  source          String   // chatbot|dashboard|api|whatsapp|asset
  conversationId  String?
  userId          String?
  lookedUpAt      DateTime @default(now())
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, lookedUpAt])
  @@index([lookupType, lookupValue])
}

// Extended warranty nudge — automated WhatsApp reminder before warranty expiry.
model ElecExtWarrantyNudge {
  id              String   @id @default(cuid())
  tenantId        String
  saleId          String
  customerPhone   String
  customerName    String
  productName     String
  warrantyEndDate DateTime
  daysBeforeExpiry Int     // typically 30
  // Offer
  offerProvider   String   // Onsitego|GoWarranty|Dealer-Direct
  offerMonths     Int      // 12/24/36
  offerPrice      Float
  offerCoverage   String?  // JSON array: ["compressor","pcb","sensor"]
  // Send tracking
  scheduledAt     DateTime
  sentAt         DateTime?
  sendStatus     String   @default("scheduled") // scheduled|sent|delivered|read|failed|skipped
  sendError      String?
  // Customer response
  customerResponded Boolean @default(false)
  customerAccepted  Boolean @default(false)
  customerResponseAt DateTime?
  // Link to AssetPromotionSend (Phase 3) — for now standalone
  assetPromotionSendId String?
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, scheduledAt])
  @@index([saleId])
  @@index([sendStatus])
}

// AMC renewal nudge — same pattern as warranty nudge, for AMC renewals.
model ElecAmcRenewalNudge {
  id              String   @id @default(cuid())
  tenantId        String
  amcContractId   String
  customerPhone   String
  customerName    String
  contractEndDate DateTime
  daysBeforeExpiry Int     // typically 30
  // Offer
  newContractPrice Float
  newContractMonths Int    @default(12)
  newCoverage     String?  // JSON array (same as before or upgraded)
  // Send tracking
  scheduledAt     DateTime
  sentAt         DateTime?
  sendStatus     String   @default("scheduled")
  sendError      String?
  customerResponded Boolean @default(false)
  customerAccepted  Boolean @default(false)
  customerResponseAt DateTime?
  assetPromotionSendId String?
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, scheduledAt])
  @@index([amcContractId])
  @@index([sendStatus])
}

// AI voice bill — log of ASR transcriptions + parsed commands.
model ElecAiVoiceBill {
  id              String   @id @default(cuid())
  tenantId        String
  audioUrl       String?  // optional — direct audio file
  audioBase64    String?  // or base64
  // ASR result
  transcript     String?
  transcriptConfidence Float?
  asrModelUsed   String?
  asrProcessingMs Int?
  // LLM parse result
  parsedJson     String?  // JSON: {productId, quantity, customerName, customerPhone, salespersonId?}
  parseModelUsed String?
  parseProcessingMs Int?
  // Draft sale
  draftSaleId    String?  // FK to ElecSale (draft created if parse successful)
  status         String   @default("transcribed") // transcribed|parsed|draft_created|confirmed|rejected|error
  errorMessage   String?
  processedAt    DateTime @default(now())
  tenant         Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, processedAt])
  @@index([status])
}

// Festival broadcast — uses existing AssetPromotion system. Stores electronics-specific
// festival campaign metadata.
model ElecFestivalBroadcast {
  id              String   @id @default(cuid())
  tenantId        String
  festivalName    String   // Diwali|Dhanteras|AkshayaTritiya|GaneshChaturthi|...
  festivalDate    DateTime
  campaignName    String
  targetSegment   String   // all_buyers|past_buyers_category_X|amc_holders|warranty_expiring|exchange_interested
  targetCount     Int      @default(0)
  // Linked AssetPromotion (Phase 3 — for now standalone)
  assetPromotionId String?
  // Message content
  messageTemplate String?
  productIds      String?  // JSON array — featured products
  offerJson       String?  // JSON: {discount_pct, flat_amount, free_delivery, free_install}
  // Send tracking
  scheduledAt    DateTime
  sentAt        DateTime?
  sendCount     Int      @default(0)
  deliveredCount Int     @default(0)
  readCount     Int      @default(0)
  clickCount    Int      @default(0)
  orderCount    Int      @default(0)
  revenueGenerated Float @default(0)
  status        String   @default("draft") // draft|scheduled|sent|completed|cancelled
  tenant        Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, festivalDate])
  @@index([status])
}

// Customer reviews — for service + product.
model ElecReview {
  id              String   @id @default(cuid())
  tenantId        String
  customerPhone   String
  customerName    String?
  reviewType      String   // product|service|install|exchange
  referenceId    String   // FK to ElecProduct / ElecServiceRequest / ElecInstallBooking / ElecExchange
  productId       String?
  rating         Int      // 1-5
  title          String?
  feedback       String?
  photosJson     String?  // JSON array of image URLs
  isPublic       Boolean  @default(true)  // visible on ASSET storefront
  isVerified     Boolean  @default(false)  // verified by purchase
  verifiedAt     DateTime?
  ownerResponse  String?
  ownerRespondedAt DateTime?
  // Source
  source         String   @default("post_service_whatsapp")  // post_service_whatsapp|post_purchase_email|asset_app|manual
  googleReviewUrl String?  // if pushed to Google
  googleReviewSubmittedAt DateTime?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  tenant         Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, reviewType, referenceId])
  @@index([customerPhone])
  @@index([isPublic])
}

// Loyalty card — per customer (linked by phone). Tier computed from lifetimeValue.
model ElecLoyaltyCard {
  id              String   @id @default(cuid())
  tenantId        String
  customerPhone   String   @unique  // one card per phone per tenant
  customerName    String?
  cardNumber      String   @unique  // ELEC-LYL-XXXXX (sequential per tenant)
  pointsBalance  Int      @default(0)  // 1 point per ₹100 spent; redeem 100 pts = ₹10
  totalEarned    Int      @default(0)
  totalRedeemed  Int      @default(0)
  lifetimeValue  Float   @default(0)
  tier           String   @default("Bronze")  // Bronze|Silver|Gold|Platinum
  tierAchievedAt DateTime?
  joinedAt       DateTime @default(now())
  lastActivityAt DateTime?
  // Tier thresholds (₹ total spent):
  //   Bronze = default (₹0-50K)
  //   Silver = ₹50K-2L (1.25x points, free delivery)
  //   Gold = ₹2L-5L (1.5x points, free delivery + install, priority service)
  //   Platinum = ₹5L+ (2x points, free delivery + install + 2 free AMC services/year)
  notes          String?
  tenant         Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, tier])
  @@index([lastActivityAt])
}

// Loyalty transaction — point earn + redeem audit trail.
model ElecLoyaltyTxn {
  id              String   @id @default(cuid())
  tenantId        String
  cardId          String
  type            String   // earn|redeem|adjust|expire
  points          Int      // +N earn, -N redeem/expire
  reason          String   // sale|service|review|signup|redeem_at_pos|expired_after_12mo|adjustment
  referenceType   String?
  referenceId     String?
  balanceBefore   Int
  balanceAfter    Int
  createdAt       DateTime @default(now())
  card            ElecLoyaltyCard @relation(fields: [cardId], references: [id], onDelete: Cascade)
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([cardId, createdAt])
  @@index([type])
}

// Customer LTV snapshot — daily recompute. Stores historical LTV for trend analysis.
model ElecCustomerLtv {
  id              String   @id @default(cuid())
  tenantId        String
  customerPhone   String
  snapshotDate    DateTime
  lifetimeValue   Float    @default(0)  // total spent across all sales
  totalPurchases  Int      @default(0)
  totalServiceSpend Float @default(0)
  totalAmcSpend   Float    @default(0)
  totalExchangesCount Int  @default(0)
  tierAtSnapshot String
  // Trends
  ltv30Days       Float    @default(0)  // spend in last 30 days
  ltv90Days       Float    @default(0)
  ltv365Days      Float    @default(0)
  isChurned       Boolean  @default(false)  // no activity in last 365 days
  churnRisk       Float    @default(0)  // 0-1 (ML model Phase 3)
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@unique([tenantId, customerPhone, snapshotDate])
  @@index([tenantId, snapshotDate])
  @@index([isChurned])
  @@index([lifetimeValue])
}
```

### 2.2 Lib file specs (under `src/lib/elec-erp/`)

**2.2.1 `warranty-ocr-service.ts` (~280 LOC)** — Z.AI VLM warranty card OCR. Uses existing `ocr-service.ts` pattern + `kirana-image-preprocessor.ts` for image cleanup.
- `runWarrantyOcr(tenantId, warrantyCardId)` → fetches ElecWarrantyCard.imageUrl, calls Z.AI VLM with prompt: "Extract from this warranty card image: brand, model, serial number, warranty start date, warranty end date, warranty months, terms and conditions, exclusions, inclusions, provider name, customer name, customer phone number. Return JSON." Saves ElecAiWarrantyCardOcr log. Updates ElecWarrantyCard with extracted fields (if confidence > 0.7). Returns `{ extractedJson, confidence, fieldConfidence }`.
- `bulkRunWarrantyOcr(tenantId, filter)` → batch-process warranty cards with ocrProcessedAt=null (e.g. 50 at a time). For each, calls runWarrantyOcr. Returns count + avg confidence.
- `correctWarrantyOcr(tenantId, warrantyCardId, fieldCorrections)` → user manually corrects fields; logs diff into ElecAiWarrantyCardOcr.correctedFields; updates ElecWarrantyCard.
- `getOcrAccuracy(tenantId, dateRange)` → returns AI accuracy per field (% of times AI was correct vs manual correction).

**2.2.2 `exchange-valuation-service.ts` (~220 LOC)** — Z.AI VLM old product valuation.
- `runExchangeValuation(tenantId, exchangeId, imageUrl?)` → calls Z.AI VLM with prompt: "Analyze this old product image. Detect: brand (text recognition), model (text), category (TV/AC/fridge/washing machine/mobile/laptop/etc.), estimated age, condition (excellent/good/fair/poor/not_working), visible defects (cracks/dents/rust/scratches), and provide a market valuation range (low/mid/high) in INR for trade-in. Return JSON." Saves ElecAiExchangeValuation log. Returns `{ extractedJson, confidence, valuation_low, valuation_mid, valuation_high }`.
- `confirmValuation(tenantId, exchangeId, finalValuation)` → dealer overrides; sets ElecExchange.valuationAmount.
- `getValuationAccuracy(tenantId, dateRange)` → AI valuation vs final dealer valuation, avg delta.

**2.2.3 `service-routing-service.ts` (~250 LOC)** — Z.AI LLM technician assignment.
- `routeServiceRequest(tenantId, serviceRequestId, options?)` → fetches the service request (issueCategory, customerZone, priority, slaDeadline). Finds candidate technicians via `findAvailableTechnician` (Phase 1). Calls Z.AI LLM with prompt: "Given this service request: {issueCategory, customerZone, priority, slaDeadline}. And these candidate technicians: [{id, name, specialities, zones, rating, currentLoad, avgResponseMins, avgResolutionMins}]. Recommend the top 3 technicians with reasoning. Return JSON." Saves ElecAiServiceRouting log. Returns `[{technicianId, score, reasons}]`. If `options.autoApply=true`, automatically assigns the top-recommended technician (logs `isAutoApplied=true`).
- `getRoutingStats(tenantId, dateRange)` → returns AI recommendation acceptance rate, AI vs human override rate, AI-recommended technician performance vs human-selected.

**2.2.4 `product-compare-service.ts` (~200 LOC)** — Side-by-side specs comparison.
- `compareProducts(tenantId, productIds[], useCase?)` → fetches ElecProduct records (with specsJson). Builds side-by-side comparison table (specs vs product). If useCase provided (e.g. "gaming", "bright living room", "office work", "battery life"), calls Z.AI LLM with prompt: "Given these product specs: {table}. Customer use case: {useCase}. Recommend which is better and why. Return JSON: {recommendation, reasoning}." Saves ElecAiProductCompare log. Returns `{ specsTable, recommendation, reasoning }`.
- `comparePopularProducts(tenantId)` → returns pre-computed comparison tables for popular pairs (Samsung QLED vs LG OLED, iPhone 16 vs Galaxy S24, etc.). Cache.
- `getComparisonStats(tenantId, dateRange)` → most compared products, comparison-driven conversion rate.

**2.2.5 `substitute-recommend-service.ts` (~200 LOC)** — Out-of-stock substitute.
- `recommendSubstitute(tenantId, originalProductId, customerPhone?)` → fetches ElecProduct. Finds candidates in same category with similar price (±20%), similar specs (e.g. similar screen size, similar capacity). Calls Z.AI LLM with prompt: "Original product X is out of stock. Recommend top 3 substitutes from these candidates: [{productId, brand, model, price, specsJson, stockQty}]. Score by similarity + availability. Return JSON." Saves ElecAiSubstituteRecommend log. Returns `[{productId, similarityScore, reasons}]`.
- `getSubstituteStats(tenantId, dateRange)` → conversion rate of substitutes vs original.

**2.2.6 `ext-warranty-nudge-service.ts` (~250 LOC)** — Auto WhatsApp nudge for extended warranty.
- `scheduleNudges(tenantId, daysBeforeExpiry=30)` → for all ElecSales with warrantyEndDate in next 30 days + no extended warranty purchased + no nudge sent yet → creates ElecExtWarrantyNudge records with scheduledAt=now. Computes offer (from ElecProduct.extendedWarrantyOptionJson or default 24-month extension at 5% of sale price).
- `sendNudge(tenantId, nudgeId)` → calls whatsapp-service.ts to send WhatsApp template message: "Hi {customerName}, your {productName} warranty expires on {warrantyEndDate}. Extend 2 years for ₹{offerPrice} — covers {offerCoverage}. Reply YES to extend." Updates sendStatus + sentAt.
- `processNudgeResponses(tenantId)` → polls WhatsApp for inbound messages + matches to nudges via outbound message ID. If response contains "YES" or "हां" → mark customerAccepted=true, create lead for owner follow-up. If "NO" → mark customerResponded=true, customerAccepted=false.
- `bulkSendDueNudges(tenantId)` → batch sends all nudges with scheduledAt <= now + sendStatus=scheduled.
- `getNudgeStats(tenantId, dateRange)` → sent count, delivered count, response rate, accepted rate, conversion (extended warranty sold), revenue generated.

**2.2.7 `amc-renewal-nudge-service.ts` (~200 LOC)** — Auto WhatsApp nudge for AMC renewal.
- `scheduleRenewalNudges(tenantId, daysBeforeExpiry=30)` → for all ElecAmcContracts with contractEndDate in next 30 days + status=active + no renewal nudge sent → creates ElecAmcRenewalNudge with newContractPrice (same as before or 10% increase).
- `sendRenewalNudge(tenantId, nudgeId)` → WhatsApp template "Hi {customerName}, your AMC for {productName} expires on {contractEndDate}. Renew for ₹{newContractPrice} — covers {newCoverage}. Reply YES to renew."
- `processRenewalResponses(tenantId)` → polls WhatsApp; if YES → create pending AMC renewal (owner confirms); if NO → mark responded.
- `bulkSendDueRenewalNudges(tenantId)` → batch send.
- `getRenewalStats(tenantId, dateRange)` → sent, delivered, response, accepted, renewed (converted to new contract), revenue generated.

**2.2.8 `voice-bill-service.ts` (~280 LOC)** — Z.AI ASR voice-assisted billing.
- `transcribeAudio(tenantId, audioUrl)` → calls Z.AI ASR with audio file. Returns `{ transcript, confidence }`. Saves to ElecAiVoiceBill.
- `parseTranscript(tenantId, voiceBillId)` → calls Z.AI LLM with prompt: "Parse this sales command: {transcript}. Extract: product name (match to catalog), quantity (default 1), customer name, customer phone. Return JSON." Returns parsed fields.
- `createDraftSale(tenantId, voiceBillId)` → uses parsed fields to create a draft ElecSale (status="draft" — not yet invoiced). Links ElecAiVoiceBill.draftSaleId.
- `confirmDraftSale(tenantId, saleId)` → owner reviews draft + confirms. Status="sold" + invoice created (Phase 1 gst-billing-service).
- `rejectDraftSale(tenantId, saleId, reason)` → status="rejected".
- `processVoiceBillPipeline(tenantId, audioUrl)` → end-to-end: transcribe → parse → create draft. Returns draft sale for owner review.

**2.2.9 `festival-broadcast-service.ts` (~220 LOC)** — Festival offer broadcast via AssetPromotion.
- `scheduleFestivalBroadcast(tenantId, input: { festivalName, festivalDate, campaignName, targetSegment, productIds[], offerJson, messageTemplate, scheduledAt })` → creates ElecFestivalBroadcast + calls AssetPromotionService to schedule the broadcast (free for followers, paid for non-followers — reuses existing AssetPromotion pricing).
- `executeFestivalBroadcast(tenantId, broadcastId)` → triggers AssetPromotion send to target segment. Updates sendCount + deliveredCount.
- `getTargetSegmentCustomers(tenantId, segment)` → returns customer phones for given segment (all_buyers / past_buyers_category_X / amc_holders / warranty_expiring / exchange_interested).
- `getBroadcastStats(tenantId, broadcastId)` → returns sendCount, deliveredCount, readCount, clickCount, orderCount, revenueGenerated, ROI.
- `getUpcomingFestivals(tenantId)` → uses kirana-festivals to get next 30 days' festivals. Suggests campaigns.

**2.2.10 `loyalty-service.ts` (~220 LOC)** — Loyalty program.
- `getOrCreateCard(tenantId, customerPhone)` → fetches or creates ElecLoyaltyCard. Generates cardNumber `ELEC-LYL-{seq}`.
- `earnPoints(tenantId, customerPhone, amount, referenceType, referenceId)` → 1 point per ₹100 spent (configurable per tier). Increments pointsBalance + totalEarned. Updates lifetimeValue. Recomputes tier if crossed threshold. Creates ElecLoyaltyTxn.
- `redeemPoints(tenantId, customerPhone, pointsToRedeem)` → 100 pts = ₹10. Decrements pointsBalance + increments totalRedeemed. Creates ElecLoyaltyTxn. Returns discount amount.
- `recomputeTier(tenantId, customerPhone)` → based on lifetimeValue: <₹50K = Bronze; ₹50K-2L = Silver; ₹2L-5L = Gold; ₹5L+ = Platinum. Updates tier + tierAchievedAt if changed.
- `getTierBenefits(tier)` → returns benefits: { pointsMultiplier, freeDelivery, freeInstall, priorityService, freeAmcServices }
- `getExpiringPoints(tenantId, customerPhone)` → points older than 12 months expire. Returns points expiring in next 30 days.
- `expireOldPoints(tenantId)` → expires points older than 12 months; creates ElecLoyaltyTxn type=expire.
- `getLoyaltyStats(tenantId, dateRange)` → total cards, tier distribution, points issued, points redeemed, redemption rate.

**2.2.11 `review-service.ts` (~180 LOC)** — Customer reviews.
- `recordReview(tenantId, input: { customerPhone, customerName?, reviewType, referenceId, productId?, rating, title?, feedback?, photosJson?, source })` → creates ElecReview. If `reviewType=service` and `referenceId=serviceRequestId`, also updates ElecServiceRequest.customerRating + customerFeedback.
- `verifyReview(tenantId, reviewId)` → checks if customer actually bought/used the service (via ElecSale or ElecServiceRequest link). Sets isVerified=true.
- `respondToReview(tenantId, reviewId, ownerResponse)` → owner replies; sets ownerResponse + ownerRespondedAt.
- `getReviews(tenantId, filter: { reviewType?, referenceId?, productId?, customerPhone?, isPublic?, isVerified?, dateRange?, page, pageSize })` → paginated.
- `getAverageRating(tenantId, reviewType?, referenceId?, productId?)` → avg rating + count.
- `pushToGoogleReview(tenantId, reviewId)` → sends customer a Google review link (via WhatsApp); records googleReviewUrl. (Phase 2: just generate the link; actual Google review submission is customer-side.)

### 2.3 API route specs (under `src/app/api/v1/electronics/`)

```
# AI warranty OCR
POST   /api/v1/electronics/warranty-cards/[id]/ocr          → runWarrantyOcr
POST   /api/v1/electronics/warranty-cards/ocr-bulk          → bulkRunWarrantyOcr (body: filter)
POST   /api/v1/electronics/warranty-cards/[id]/ocr-correct  → correctWarrantyOcr
GET    /api/v1/electronics/warranty-cards/ocr-accuracy       → getOcrAccuracy (query: dateRange)

# AI exchange valuation
POST   /api/v1/electronics/exchanges/[id]/valuate-ai        → runExchangeValuation (body: imageUrl?)
POST   /api/v1/electronics/exchanges/[id]/confirm-valuation → confirmValuation (body: finalValuation)
GET    /api/v1/electronics/exchanges/valuation-accuracy      → getValuationAccuracy (query: dateRange)

# AI service routing
POST   /api/v1/electronics/service-requests/[id]/ai-route   → routeServiceRequest (body: {autoApply?})
GET    /api/v1/electronics/service-requests/ai-routing-stats → getRoutingStats (query: dateRange)

# AI product comparison
POST   /api/v1/electronics/ai/compare-products               → compareProducts (body: {productIds[], useCase?})
GET    /api/v1/electronics/ai/popular-comparisons            → comparePopularProducts
GET    /api/v1/electronics/ai/comparison-stats               → getComparisonStats (query: dateRange)

# AI substitute recommendation
POST   /api/v1/electronics/ai/substitute                    → recommendSubstitute (body: {originalProductId, customerPhone?})
GET    /api/v1/electronics/ai/substitute-stats               → getSubstituteStats (query: dateRange)

# Warranty lookup log
GET    /api/v1/electronics/warranty-lookup-log               → list lookups (filter: lookupType, lookupValue, source, dateRange, page, pageSize)

# Extended warranty nudge
POST   /api/v1/electronics/ext-warranty-nudges/schedule     → scheduleNudges (body: {daysBeforeExpiry})
POST   /api/v1/electronics/ext-warranty-nudges/[id]/send    → sendNudge
POST   /api/v1/electronics/ext-warranty-nudges/bulk-send    → bulkSendDueNudges
POST   /api/v1/electronics/ext-warranty-nudges/process-responses → processNudgeResponses
GET    /api/v1/electronics/ext-warranty-nudges               → list (filter: status, dateRange)
GET    /api/v1/electronics/ext-warranty-nudges/stats         → getNudgeStats (query: dateRange)

# AMC renewal nudge
POST   /api/v1/electronics/amc-renewal-nudges/schedule       → scheduleRenewalNudges (body: {daysBeforeExpiry})
POST   /api/v1/electronics/amc-renewal-nudges/[id]/send      → sendRenewalNudge
POST   /api/v1/electronics/amc-renewal-nudges/bulk-send      → bulkSendDueRenewalNudges
POST   /api/v1/electronics/amc-renewal-nudges/process-responses → processRenewalResponses
GET    /api/v1/electronics/amc-renewal-nudges               → list
GET    /api/v1/electronics/amc-renewal-nudges/stats          → getRenewalStats

# Voice bill
POST   /api/v1/electronics/voice-bill/transcribe             → transcribeAudio (body: {audioUrl})
POST   /api/v1/electronics/voice-bill/process                → processVoiceBillPipeline (body: {audioUrl}) — end-to-end
POST   /api/v1/electronics/voice-bill/[id]/parse             → parseTranscript
POST   /api/v1/electronics/voice-bill/[id]/create-draft      → createDraftSale
POST   /api/v1/electronics/voice-bill/[id]/draft/[saleId]/confirm → confirmDraftSale
POST   /api/v1/electronics/voice-bill/[id]/draft/[saleId]/reject → rejectDraftSale
GET    /api/v1/electronics/voice-bill                        → list (filter: status, dateRange)

# Festival broadcast
POST   /api/v1/electronics/festival-broadcasts              → scheduleFestivalBroadcast
POST   /api/v1/electronics/festival-broadcasts/[id]/execute  → executeFestivalBroadcast
GET    /api/v1/electronics/festival-broadcasts              → list (filter: status, festivalName, dateRange)
GET    /api/v1/electronics/festival-broadcasts/[id]          → detail with stats
GET    /api/v1/electronics/festival-broadcasts/upcoming-festivals → getUpcomingFestivals
GET    /api/v1/electronics/festival-broadcasts/target-segment → getTargetSegmentCustomers (query: segment)

# Reviews
POST   /api/v1/electronics/reviews                          → recordReview
POST   /api/v1/electronics/reviews/[id]/verify              → verifyReview
POST   /api/v1/electronics/reviews/[id]/respond             → respondToReview (body: ownerResponse)
GET    /api/v1/electronics/reviews                          → list (filter: reviewType, referenceId, productId, customerPhone, isPublic, isVerified, dateRange)
GET    /api/v1/electronics/reviews/average                  → getAverageRating (query: reviewType, referenceId, productId)
POST   /api/v1/electronics/reviews/[id]/push-google         → pushToGoogleReview

# Loyalty
POST   /api/v1/electronics/loyalty/earn                      → earnPoints (body: customerPhone, amount, referenceType, referenceId)
POST   /api/v1/electronics/loyalty/redeem                    → redeemPoints (body: customerPhone, pointsToRedeem)
GET    /api/v1/electronics/loyalty/card/[phone]             → getOrCreateCard
POST   /api/v1/electronics/loyalty/recompute-tier            → recomputeTier (body: customerPhone)
GET    /api/v1/electronics/loyalty/tier-benefits             → getTierBenefits (query: tier)
GET    /api/v1/electronics/loyalty/expiring                  → getExpiringPoints (body: customerPhone)
POST   /api/v1/electronics/loyalty/expire-old               → expireOldPoints
GET    /api/v1/electronics/loyalty/stats                    → getLoyaltyStats (query: dateRange)

# WhatsApp catalog (uses existing whatsapp-service.ts)
POST   /api/v1/electronics/whatsapp-catalog/sync             → push product catalog to WhatsApp Business Catalogue (body: productIds[])
POST   /api/v1/electronics/whatsapp-catalog/clear            → clear catalog
GET    /api/v1/electronics/whatsapp-catalog/status            → catalog sync status

# Bulk WhatsApp broadcast (uses existing whatsapp-service.ts + AssetPromotion)
POST   /api/v1/electronics/bulk-whatsapp/segment             → get target segment
POST   /api/v1/electronics/bulk-whatsapp/send                → send bulk WhatsApp (body: {segment, messageTemplate, productIds?, scheduleAt?})
GET    /api/v1/electronics/bulk-whatsapp/history             → list broadcasts
```

**Total Phase 2: ~45 new API routes.**

### 2.4 Dashboard tab additions

6 new sub-tabs inside electronics-tab.tsx:

16. **AI Tools** — warranty OCR processor (upload card → view AI extraction → correct → save), exchange valuation processor (upload image → AI valuation → confirm), service routing suggester (select request → AI suggests top 3 technicians), product comparison (select 2-3 products → side-by-side), substitute recommender (select out-of-stock product → AI suggests substitutes)
17. **Warranty Lookup Log** — table of all warranty lookups (chatbot/dashboard/whatsapp) with filter by source + date
18. **Nudges** — combined view: extended warranty nudges + AMC renewal nudges with scheduled/sent/delivered/read/accepted stats; bulk send button; response processing
19. **Voice Bill** — record audio (browser microphone) → ASR transcribes → LLM parses → draft sale preview → confirm. Show recent voice bills.
20. **Festival Broadcast** — upcoming festivals (Diwali/Dhanteras/etc.); create campaign (select segment + products + offer + message template + schedule); execute; view stats (sent/delivered/read/click/order/revenue/ROI)
21. **Reviews + Loyalty** — combined: reviews list (respond to customer), loyalty stats (cards by tier, points issued/redeemed, redemption rate), per-customer loyalty card view (points balance + tier + benefits)

### 2.5 Testing requirements (`tests/phase2-elec-ai.test.ts`, ~550 LOC, ≥14 test cases)

```
1. Warranty card OCR (Z.AI VLM):
   - uploadWarrantyCard with test-assets/test-warranty-card.png → creates card
   - runWarrantyOcr calls VLM → extracts brand="Samsung" + serial="..." + warranty months=12 with confidence > 0.7
   - extracted fields populate ElecWarrantyCard.ocrRawText + brand + model + serialNumber + warrantyMonths + warrantyStartDate + warrantyEndDate
   - correctWarrantyOcr overrides warrantyMonths from 12 to 24 → logs diff
   - getOcrAccuracy for dateRange returns AI accuracy per field
   ✓

2. Exchange valuation (Z.AI VLM):
   - createExchange with image of old Samsung 32" LED in good condition
   - runExchangeValuation calls VLM → extracts brand="Samsung" + condition="good" + valuation_low=2500 + valuation_mid=3500 + valuation_high=4500
   - confirmValuation with finalValuation=3500 → sets ElecExchange.valuationAmount
   - getValuationAccuracy returns avg delta between AI valuation_mid and finalValuation
   ✓

3. Service routing (Z.AI LLM):
   - Create service request with issueCategory="not-cooling" + customerZone="north-delhi" + priority="high"
   - routeServiceRequest returns top 3 technicians with reasons ("speciality AC match", "zone match", "rating 4.8", "low current load")
   - with autoApply=true → assigns top-recommended; logs isAutoApplied=true
   - getRoutingStats returns AI acceptance rate
   ✓

4. Product comparison:
   - compareProducts([samsungQledId, lgOledId], useCase="bright living room")
   - returns specs table with screen size, panel, refresh, brightness, price
   - LLM recommends Samsung QLED for bright living room (higher brightness)
   - compareProducts with useCase="cinema" → LLM recommends LG OLED (better blacks)
   - comparePopularProducts returns cached pairs
   ✓

5. Substitute recommendation:
   - recommendSubstitute for out-of-stock Samsung Galaxy S24
   - returns top 3 substitutes: iPhone 15 (similar price), OnePlus 12 (similar price), Xiaomi 14 (similar price)
   - similarityScore + reasons (price match, similar camera, similar processor)
   ✓

6. Warranty lookup log:
   - customer WhatsApps "my AC warranty?" → bot calls getWarrantyStatusByPhone → logs ElecWarrantyLookupLog with lookupType=phone, source=chatbot, resultsCount=2
   - dashboard owner enters serial → logs lookupType=serial, source=dashboard
   - list returns filterable history
   ✓

7. Extended warranty nudge:
   - ElecSale with warrantyEndDate = today + 28 days + no extended warranty purchased
   - scheduleNudges(30) → creates ElecExtWarrantyNudge with scheduledAt=now + offer (24-month extension at ₹2,500)
   - sendNudge calls whatsapp-service → sendStatus=sent, sentAt=now
   - simulate customer reply "YES" → processNudgeResponses sets customerResponded=true, customerAccepted=true
   - bulkSendDueNudges sends all scheduled nudges
   - getNudgeStats returns sent count, response rate, accepted rate
   ✓

8. AMC renewal nudge:
   - ElecAmcContract with contractEndDate = today + 28 days
   - scheduleRenewalNudges(30) → creates ElecAmcRenewalNudge
   - sendRenewalNudge → sendStatus=sent
   - customer replies YES → processRenewalResponses → owner alerted to renew
   - getRenewalStats
   ✓

9. Voice bill (Z.AI ASR + LLM):
   - transcribeAudio with audio of "sell one Samsung Galaxy S24 256GB graphite to Rahul Sharma phone 9876543210" → returns transcript
   - parseTranscript → Z.AI LLM parses to { productId: matched, quantity: 1, customerName: "Rahul Sharma", customerPhone: "9876543210" }
   - createDraftSale → creates ElecSale with status=draft
   - confirmDraftSale → status=sold + invoice created
   - rejectDraftSale → status=rejected
   - processVoiceBillPipeline end-to-end returns draft sale for review
   ✓

10. Festival broadcast:
   - scheduleFestivalBroadcast for "Diwali" + segment="past_buyers_category_AC" + productIds=[AC models] + offerJson={discount_pct:10} + messageTemplate + scheduledAt
   - getTargetSegmentCustomers("past_buyers_category_AC") returns 200 customer phones (from past AC sales)
   - executeFestivalBroadcast → triggers AssetPromotion send; updates sendCount=200, deliveredCount=180
   - simulate customer reads + clicks → updates readCount, clickCount
   - simulate order placed → updates orderCount, revenueGenerated
   - getBroadcastStats returns ROI = revenueGenerated / campaign cost
   - getUpcomingFestivals returns Dhanteras + Diwali + Bhai Dooj in next 30 days
   ✓

11. Customer reviews:
   - recordReview for serviceRequestId + rating=5 + feedback="Great service" → creates ElecReview + updates ElecServiceRequest.customerRating
   - verifyReview checks ElecSale exists for this customer → isVerified=true
   - respondToReview with ownerResponse="Thank you!" → sets ownerResponse + ownerRespondedAt
   - getReviews filter by reviewType=service + isPublic=true → returns public reviews
   - getAverageRating for productId returns 4.5 avg with 23 reviews
   - pushToGoogleReview generates Google review link
   ✓

12. Loyalty program:
   - getOrCreateCard for new customer phone → creates card with cardNumber="ELEC-LYL-0001", tier="Bronze"
   - earnPoints for amount=₹10,000 (₹100 spent = 1 point) → 100 points earned, lifetimeValue=₹10,000
   - earnPoints again for amount=₹50,000 → 500 points + lifetimeValue=₹60,000 → tier crosses ₹50K threshold → tier="Silver" (1.25x multiplier for future)
   - redeemPoints 250 points → 250 pts = ₹25 discount; pointsBalance decremented
   - recomputeTier for lifetimeValue=₹3L → tier="Gold" (₹2L threshold)
   - recomputeTier for lifetimeValue=₹8L → tier="Platinum" (₹5L+ threshold)
   - getTierBenefits("Gold") returns {pointsMultiplier:1.5, freeDelivery:true, freeInstall:true, priorityService:true, freeAmcServices:0}
   - getExpiringPoints returns points older than 11 months (expiring in next 30 days)
   - expireOldPoints → creates ElecLoyaltyTxn type=expire for points older than 12 months
   - getLoyaltyStats returns tier distribution + redemption rate
   ✓

13. WhatsApp catalog sync:
   - sync with productIds=[10 products] → calls whatsapp-service to push catalog
   - status returns "synced" with 10 items
   - clear → empties catalog
   ✓

14. Bulk WhatsApp broadcast:
   - get target segment "all past AC buyers" → 500 customers
   - send bulk WhatsApp with message "AC service offer: book before March 31 for ₹1,999 (was ₹2,500)" + productIds=[service SKU]
   - history shows broadcast with stats (sent 500, delivered 450, read 300, clicked 50, ordered 10, revenue ₹19,990)
   ✓
```

### 2.6 Acceptance criteria

- [ ] Warranty card OCR via Z.AI VLM with confidence scoring + manual correction
- [ ] Exchange valuation via Z.AI VLM with low/mid/high range + dealer override
- [ ] Service request auto-routing via Z.AI LLM with top-3 recommendations + reasoning + optional auto-apply
- [ ] Product comparison generator with use-case-aware recommendation
- [ ] Out-of-stock substitute recommendation with similarity score + reasons
- [ ] Extended warranty nudge with WhatsApp send + response processing + stats
- [ ] AMC renewal nudge with WhatsApp send + response processing + stats
- [ ] Voice bill via Z.AI ASR + LLM with draft sale creation + confirm/reject
- [ ] Festival broadcast via existing AssetPromotion with target segment + stats + ROI
- [ ] Customer reviews with verify + respond + Google review push
- [ ] Loyalty program with tier thresholds + earn/redeem + tier benefits + point expiration + stats
- [ ] WhatsApp catalog sync
- [ ] Bulk WhatsApp broadcast with segment targeting + history + stats
- [ ] 14+ test cases pass
- [ ] Phase 1 regression check (all Phase 1 tests still pass)
- [ ] Lint clean + dev server healthy + Agent Browser self-verify

### 2.7 Estimated LOC for Phase 2: ~5,500

- Schema additions (10 new models): ~450
- 11 lib files: ~2,500
- 45 API routes: ~1,500
- 6 new dashboard sub-tabs: ~1,000
- Test file: ~550

---

## PHASE 3 — Premium + E-commerce + Integrations (6-8 weeks, ~5,500 LOC)

**Goal:** Add the **premium integrations** that scale MindStack to compete with Ginesys + Retail Pro for large dealers (Anand persona): Bajaj/HDFC EMI partner API, Onsitego/GoWarranty extended warranty integration, brand service center API (Samsung/LG/Whirlpool), e-waste EPR tracking, energy efficiency scoring, invoice QR code, ASSET catalog listing, online order intake, smart home registration, BIS cert tracking, bulk WhatsApp broadcast analytics. Plus a consumer-side invoice QR code web app.

### 3.1 Prisma models (append at end of schema.prisma)

```prisma
// ─── Electronics Phase 3: Premium integrations + e-commerce + compliance ───

// EMI partner — partner config (Bajaj Finserv, HDFC, TVS Credit, IDFC First).
model ElecEmiPartner {
  id              String   @id @default(cuid())
  tenantId        String
  partnerCode     String   // BAJAJ|HDFC|TVS|IDFC
  partnerName    String
  partnerMerchantId String? // merchant ID at partner
  apiKey          String?  // API key (encrypted)
  apiSecret      String?  // API secret (encrypted)
  // API endpoints
  apiBaseUrl     String?
  apiCheckPreapprovedPath String?  // check pre-approved offers
  apiCreateLoanPath String?  // create EMI loan
  apiStatusCheckPath String?
  apiWebhookSecret String?
  // Configuration
  isActive       Boolean  @default(true)
  defaultCommissionPct Float @default(0.75)  // 0.75% of loan amount — typical
  rateCardJson   String?  // JSON: {tenure_months: rate_pct} for live rate lookup (Phase 3 cached)
  lastRateSyncAt DateTime?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  tenant         Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  applications   ElecEmiApplication[]
  @@unique([tenantId, partnerCode])
  @@index([isActive])
}

// EMI application — when customer applies for EMI at counter; can come from
// partner API (Bajaj Insta EMI Card) or manual entry.
model ElecEmiApplication {
  id              String   @id @default(cuid())
  tenantId        String
  partnerId       String   // FK to ElecEmiPartner
  saleId          String?  // FK to ElecSale (linked after sale)
  customerPhone   String
  customerName    String
  customerPan     String?
  amount          Float
  tenureMonths    Int
  // Partner API fields
  partnerApplicationNo String?  // partner's reference number
  isPreApproved   Boolean  @default(false)
  preApprovedAmount Float?
  ratePct         Float?
  processingFee   Float?
  // Status
  status          String   @default("initiated")  // initiated|pre_approved|approved|rejected|disbursed|failed
  rejectionReason String?
  // Commission
  commissionPct   Float?
  commissionAmount Float?
  // Audit
  partnerApiResponse String?  // raw API response JSON
  appliedAt       DateTime @default(now())
  approvedAt      DateTime?
  disbursedAt     DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant       @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  partner         ElecEmiPartner @relation(fields: [partnerId], references: [id], onDelete: Cascade)
  sale            ElecSale?    @relation(fields: [saleId], references: [id], onDelete: SetNull)
  @@index([tenantId, status])
  @@index([partnerId, appliedAt])
}

// Extended warranty partner — Onsitego, GoWarranty, CoverFox.
model ElecExtWarrantyPartner {
  id              String   @id @default(cuid())
  tenantId        String
  partnerCode     String   // ONSITEGO|GOWARRANTY|COVERFOX|DEALER_DIRECT
  partnerName    String
  partnerMerchantId String?
  apiKey          String?
  apiSecret      String?
  apiBaseUrl     String?
  apiCreatePolicyPath String?
  apiStatusCheckPath String?
  apiWebhookSecret String?
  isActive       Boolean  @default(true)
  commissionPct  Float    @default(10)  // 5-15% of warranty price
  planCatalogJson String?  // JSON: [{months, price_pct_of_product_price, coverage_inclusions, coverage_exclusions}]
  lastPlanSyncAt DateTime?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  tenant         Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  sales          ElecExtWarrantySale[]
  @@unique([tenantId, partnerCode])
  @@index([isActive])
}

// Extended warranty sale — when customer buys extended warranty at counter.
model ElecExtWarrantySale {
  id              String   @id @default(cuid())
  tenantId        String
  partnerId       String   // FK to ElecExtWarrantyPartner
  saleId          String?  // FK to ElecSale (the product sale)
  productId       String?  // FK to ElecProduct
  customerName    String
  customerPhone   String
  customerEmail   String?
  // Plan
  planMonths     Int      // 12/24/36
  planPrice      Float
  coverage       String?  // JSON array: ["compressor","pcb","sensor"]
  // Partner policy
  partnerPolicyNo String?
  partnerPolicyPdfUrl String?
  // Commission
  commissionPct  Float?
  commissionAmount Float?
  // Status
  status         String   @default("initiated")  // initiated|issued|cancelled|claimed|expired
  // Claim tracking (if customer files a claim against this policy)
  claimCount     Int      @default(0)
  totalClaimAmount Float @default(0)
  partnerApiResponse String?
  issuedAt       DateTime?
  expiresAt      DateTime?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  tenant         Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  partner        ElecExtWarrantyPartner @relation(fields: [partnerId], references: [id], onDelete: Cascade)
  sale           ElecSale? @relation(fields: [saleId], references: [id], onDelete: SetNull)
  @@index([tenantId, status])
  @@index([saleId])
  @@index([customerPhone])
}

// E-waste log — track e-waste items collected from customers for EPR compliance.
model ElecEwasteLog {
  id              String   @id @default(cuid())
  tenantId        String
  // Source
  sourceType      String   // customer_drop_off|exchange_scrap|repair_replace|recall
  sourceId        String?  // FK to ElecExchange / ElecServiceRequest / ElecProduct (recall)
  customerPhone   String?
  customerName    String?
  // Item
  category        String   // Mobile|Laptop|TV|AC|Refrigerator|WashingMachine|Audio|Camera|Battery|Charger|Other
  brand           String?
  model           String?
  serialNumber    String?
  weightKg       Float?
  condition       String   @default("non_working") // working|non_working|broken
  // Collection
  collectedAt     DateTime @default(now())
  collectedBy     String?
  // Disposal
  recyclingPartnerId String?  // FK to Supplier (with supplierType="recycler")
  disposalStatus   String   @default("collected") // collected|sent_to_recycler|recycled|disposed
  disposalDate     DateTime?
  eprCertificateUrl String?  // EPR credit certificate from recycler
  // EPR credit
  eprCreditKg    Float?
  eprCreditValue Float?  // ₹ value of the EPR credit (tradeable)
  notes          String?
  photosJson     String?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  tenant         Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, collectedAt])
  @@index([category, disposalStatus])
  @@index([customerPhone])
}

// E-waste pickup — scheduled pickup of e-waste by recycling partner.
model ElecEwastePickup {
  id              String   @id @default(cuid())
  tenantId        String
  recyclingPartnerId String
  pickupDate     DateTime
  status         String   @default("scheduled") // scheduled|picked_up|cancelled
  ewasteLogIds   String?  // JSON array of ElecEwasteLog IDs included in this pickup
  totalWeightKg Float?
  totalEprCreditKg Float?
  driverName     String?
  vehicleNo      String?
  arrivedAt      DateTime?
  completedAt    DateTime?
  notes          String?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  tenant         Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, pickupDate])
  @@index([status])
}

// Smart home registration — for IoT products, register serial with manufacturer's
// smart home platform (Samsung SmartThings, LG ThinQ, Apple HomeKit, Amazon Alexa,
// Google Home).
model ElecSmartHomeRegistration {
  id              String   @id @default(cuid())
  tenantId        String
  saleId          String?  // FK to ElecSale
  serialId        String?  // FK to ElecSerial
  customerPhone   String
  customerName    String
  platform        String   // SamsungSmartThings|LGThinQ|AppleHomeKit|AmazonAlexa|GoogleHome|MiHome|Other
  productId       String?
  serialNumber    String?
  // Registration
  platformRegistrationId String?  // platform's registration ID
  platformRegisteredAt    DateTime?
  platformActivationUrl  String?  // customer activation URL
  platformQrCodeUrl      String?
  status         String   @default("initiated") // initiated|registered|activated|failed
  notes          String?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  tenant         Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, platform])
  @@index([customerPhone])
}

// Invoice QR code — generated per sale; customer scans → opens web app with
// digital warranty card + service history + extended warranty offer + raise service request.
model ElecInvoiceQr {
  id              String   @id @default(cuid())
  tenantId        String
  saleId          String   @unique
  qrPayload       String   // URL: https://app.mindstack.ai/electronics/inv/{token}
  qrImageUrl      String?  // generated QR image URL (PNG)
  qrToken         String   @unique  // random token in URL
  scanCount       Int      @default(0)
  lastScannedAt   DateTime?
  // Generated
  generatedAt     DateTime @default(now())
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  sale            ElecSale @relation(fields: [saleId], references: [id], onDelete: Cascade)
  @@index([tenantId, generatedAt])
  @@index([qrToken])
}

// Online order — order from external channel (Amazon/Flipkart/own website/ONDC/ASSET).
model ElecOnlineOrder {
  id              String   @id @default(cuid())
  tenantId        String
  channel         String   // amazon|flipkart|tata_neu|jiomart|own_website|ondc|asset|instagram
  channelOrderId String   // channel's order ID
  // Customer
  customerName    String
  customerPhone   String
  customerEmail   String?
  customerAddress String
  customerCity    String?
  customerState   String?
  customerPincode String?
  // Items
  itemsJson       String   // JSON: [{productId, quantity, price, hsnCode, gstRate}]
  // Money
  subtotalProducts Float
  subtotalDiscount Float
  shippingCharges Float
  totalTaxable    Float
  cgstAmount      Float
  sgstAmount      Float
  igstAmount      Float
  grandTotal      Float
  // Payment
  paymentMethod   String   // COD|prepaid|emi
  paymentStatus   String   @default("pending") // pending|paid|failed|refunded
  paidAmount      Float    @default(0)
  // Fulfillment
  fulfillmentMode String   @default("ship") // ship|pickup|click_collect
  fulfillmentStatus String @default("new") // new|accepted|packed|shipped|delivered|cancelled|returned
  saleId          String?  // FK to ElecSale (after sync to local sale)
  universalInvoiceId String? // FK to UniversalInvoice
  // Channel webhook / API
  channelApiResponse String?
  placedAt       DateTime
  acceptedAt     DateTime?
  packedAt       DateTime?
  shippedAt      DateTime?
  deliveredAt    DateTime?
  trackingNumber String?
  trackingCarrier String?
  notes          String?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  tenant         Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  sale           ElecSale? @relation(fields: [saleId], references: [id], onDelete: SetNull)
  @@unique([tenantId, channel, channelOrderId])
  @@index([tenantId, fulfillmentStatus])
  @@index([channel, placedAt])
}

// Brand service API config — per-brand config for service center API integration.
model ElecBrandServiceApiConfig {
  id              String   @id @default(cuid())
  tenantId        String
  brandCode       String   // SAMSUNG|LG|WHIRLPOOL|VOLTAS|GODREJ|IFB|BOSCH|SONY|PANASONIC|HAIER|DAIKIN|BLUE_STAR
  brandName      String
  // API config
  apiBaseUrl     String?
  apiKey         String?
  apiSecret      String?
  dealerCode     String?  // dealer code at brand portal
  apiCreateTicketPath String?
  apiStatusCheckPath String?
  apiWebhookSecret String?
  // Capabilities
  supportsAutoTicket Boolean @default(false)
  supportsWarrantyCheck Boolean @default(false)
  supportsPartsOrder Boolean @default(false)
  isActive       Boolean  @default(true)
  lastSyncAt     DateTime?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  tenant         Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  brandRequests  ElecBrandServiceRequest[]
  @@unique([tenantId, brandCode])
  @@index([isActive])
}

// Brand service request — when a warranty claim is registered with brand service center.
model ElecBrandServiceRequest {
  id              String   @id @default(cuid())
  tenantId        String
  brandConfigId   String
  serviceRequestId String?  // FK to ElecServiceRequest (local)
  customerPhone   String
  customerName    String
  productBrand    String
  productModel    String
  serialNumber    String
  issueDescription String
  // Brand's ticket
  brandTicketNo   String?
  brandTicketStatus String?
  brandEngineerName String?
  brandEngineerPhone String?
  brandScheduledAt DateTime?
  brandResolvedAt  DateTime?
  brandResolutionNotes String?
  // Parts used by brand
  partsUsedByBrand String?  // JSON: [{partName, qty, price}]
  // Cost
  warrantyCovered Boolean @default(true)
  customerPaidAmount Float @default(0)
  // Sync
  brandApiResponse String?
  lastSyncAt      DateTime?
  status          String   @default("initiated") // initiated|registered|scheduled|in_progress|resolved|rejected|cancelled
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  brandConfig     ElecBrandServiceApiConfig @relation(fields: [brandConfigId], references: [id], onDelete: Cascade)
  serviceRequest  ElecServiceRequest? @relation(fields: [serviceRequestId], references: [id], onDelete: SetNull)
  @@index([tenantId, status])
  @@index([brandTicketNo])
}

// Energy savings calculation — for appliance customers (AC, refrigerator, washing machine),
// computes estimated electricity cost savings from 5-star vs 3-star vs 1-star.
model ElecEnergySavingsCalc {
  id              String   @id @default(cuid())
  tenantId        String
  productId       String   // the higher-rated product (e.g. 5-star)
  comparisonProductId String?  // the lower-rated product (e.g. 3-star)
  customerPhone   String?
  // Inputs
  hoursPerDayUsage Int
  daysPerYearUsage Int
  electricityRate Float   // ₹/kWh (default ₹8/kWh)
  // Outputs
  productAnnualKwh Float
  comparisonAnnualKwh Float?
  annualSavingsKwh Float?
  annualSavingsRupees Float?
  fiveYearSavingsRupees Float?
  paybackYears Float?  // years to recover price premium via electricity savings
  // Generated
  calculationJson String?  // full breakdown
  createdAt       DateTime @default(now())
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, productId])
  @@index([customerPhone])
}

// ASSET catalog listing — sync of electronics catalog to ASSET app for hyperlocal discovery.
model ElecAssetListing {
  id              String   @id @default(cuid())
  tenantId        String
  productId       String   @unique  // one listing per product
  assetListingId  String?  // FK to AssetListing (existing model)
  // Listing state
  status          String   @default("draft") // draft|listed|paused|unlisted
  // SEO + display
  metaTitle       String?
  metaDescription String?
  displayPrice    Float?  // price shown on ASSET (could differ from MRP for promotions)
  displayMrp      Float?
  displayDiscountPct Float?
  isFeatured      Boolean @default(false)
  isClickCollect  Boolean @default(true)
  isDelivery      Boolean @default(true)
  deliveryRadiusKm Int?
  // Analytics
  viewCount       Int      @default(0)
  clickCount     Int      @default(0)
  addToCartCount Int      @default(0)
  orderCount      Int      @default(0)
  conversionRate Float?  // computed
  // Sync
  lastSyncedAt    DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, status])
  @@index([isFeatured])
}

// ASSET order — when a customer places an order on ASSET for an electronics store.
model ElecAssetOrder {
  id              String   @id @default(cuid())
  tenantId        String
  assetConsumerId String?  // FK to AssetConsumer (existing model)
  customerName    String
  customerPhone   String
  customerEmail   String?
  customerAddress String?
  customerPincode String?
  // Items
  itemsJson       String   // JSON: [{productId, quantity, price}]
  totalAmount     Float
  // Fulfillment
  fulfillmentMode String   @default("click_collect") // click_collect|delivery
  status          String   @default("placed") // placed|accepted|ready_for_pickup|picked_up|out_for_delivery|delivered|cancelled
  onlineOrderId   String?  // FK to ElecOnlineOrder (linked after sync)
  // Payment
  paymentMethod   String   @default("upi")
  paymentStatus   String   @default("pending")
  razorpayPaymentId String?
  razorpayOrderId String?
  razorpaySignature String?
  // Tracking
  placedAt       DateTime @default(now())
  acceptedAt     DateTime?
  readyAt        DateTime?
  pickedUpAt     DateTime?
  deliveredAt    DateTime?
  cancelledAt    DateTime?
  cancelReason   String?
  notes          String?
  createdAt      DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  onlineOrder     ElecOnlineOrder? @relation(fields: [onlineOrderId], references: [id], onDelete: SetNull)
  @@index([tenantId, status])
  @@index([customerPhone])
}

// BIS certificate tracking — per product, track BIS CRS certificate validity.
model ElecBisCert {
  id              String   @id @default(cuid())
  tenantId        String
  productId       String?
  productBrand    String?
  productModel    String?
  certNumber      String   @unique  // BIS CRS certificate number
  certStandard    String?  // IS 13252 (Part 1):2010 etc.
  certIssuedAt    DateTime?
  certValidUntil  DateTime?
  certDocumentUrl String?
  certifyingLabName String?
  // Alerts
  expiryAlertSentAt DateTime?
  expiryAlert90SentAt DateTime?
  expiryAlert30SentAt DateTime?
  notes          String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, certValidUntil])
  @@index([productId])
}

// Bulk WhatsApp broadcast log — log of bulk sends (uses existing whatsapp-service.ts).
model ElecBulkWaBroadcast {
  id              String   @id @default(cuid())
  tenantId        String
  broadcastName   String
  targetSegment   String   // all_buyers|past_buyers_category_X|amc_holders|warranty_expiring|exchange_interested|custom_segment
  targetCount    Int      @default(0)
  messageTemplate String
  productIds      String?  // JSON array
  campaignType    String   @default("general") // general|festival|service_reminder|product_launch|exchange_offer
  // Send tracking
  scheduledAt    DateTime
  sentAt        DateTime?
  sendCount     Int      @default(0)
  deliveredCount Int     @default(0)
  readCount     Int      @default(0)
  clickCount    Int      @default(0)
  orderCount    Int      @default(0)
  revenueGenerated Float @default(0)
  costIncurred  Float    @default(0)
  status        String   @default("draft") // draft|scheduled|sent|completed|cancelled
  notes         String?
  createdAt      DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, campaignType, scheduledAt])
  @@index([status])
}
```

### 3.2 Lib file specs (under `src/lib/elec-erp/`)

**3.2.1 `bajaj-emi-service.ts` (~250 LOC)** — Bajaj Finserv EMI partner API.
- `checkPreApproved(tenantId, customerPhone, amount)` → calls Bajaj API `GET /api/v1/insta-emi-card/check-preapproved?phone=X&amount=Y` (mock in dev: returns 70% pre-approved for known test numbers). Returns `{ isPreApproved, preApprovedAmount, ratePct }`.
- `createLoan(tenantId, applicationId, input: { amount, tenureMonths, customerPan, productId, saleId })` → calls Bajaj API `POST /api/v1/loans/create` with merchant API key. Returns partnerApplicationNo + status. Updates ElecEmiApplication.status + approvedAt.
- `checkStatus(tenantId, applicationId)` → polls Bajaj API for status; updates ElecEmiApplication.status.
- `webhookHandler(tenantId, payload, signature)` → verifies signature; updates application status (disbursed/rejected).
- `syncRateCard(tenantId, partnerId)` → fetches latest rate card from Bajaj; caches in ElecEmiPartner.rateCardJson.

**3.2.2 `hdfc-emi-service.ts` (~200 LOC)** — HDFC Bank EMI partner API. Similar interface to Bajaj.
- `checkPreApproved`, `createLoan`, `checkStatus`, `webhookHandler`, `syncRateCard`.

**3.2.3 `onsitego-service.ts` (~280 LOC)** — Onsitego extended warranty API.
- `getPlanCatalog(tenantId, productId)` → fetches applicable plans from Onsitego (e.g. 12-month at 6% of product price, 24-month at 9%, 36-month at 12%). Caches in ElecExtWarrantyPartner.planCatalogJson.
- `createPolicy(tenantId, saleId, planMonths, customerName, customerPhone, customerEmail, productBrand, productModel, serialNumber)` → calls Onsitego API `POST /api/v1/policies` with merchant API key. Returns partnerPolicyNo + partnerPolicyPdfUrl. Updates ElecExtWarrantySale.status=issued.
- `checkPolicyStatus(tenantId, warrantySaleId)` → polls Onsitego for status.
- `fileClaim(tenantId, warrantySaleId, claimDetails)` → creates claim with Onsitego.
- `webhookHandler(tenantId, payload, signature)` → policy issued / claim approved / claim rejected.
- `getCommissionReport(tenantId, dateRange)` → commissions earned in date range.

**3.2.4 `gowarranty-service.ts` (~250 LOC)** — GoWarranty extended warranty API. Similar interface.
- `getPlanCatalog`, `createPolicy`, `checkPolicyStatus`, `fileClaim`, `webhookHandler`, `getCommissionReport`.

**3.2.5 `ewaste-service.ts` (~280 LOC)** — E-waste EPR tracking.
- `logEwaste(tenantId, input: { sourceType, sourceId?, customerPhone?, customerName?, category, brand?, model?, serialNumber?, weightKg?, condition, photosJson?, notes? })` → creates ElecEwasteLog.
- `listEwaste(tenantId, filter: { category, disposalStatus, dateRange, page, pageSize })` → paginated.
- `schedulePickup(tenantId, input: { recyclingPartnerId, pickupDate, ewasteLogIds[] })` → creates ElecEwastePickup; updates each log's disposalStatus=sent_to_recycler.
- `markPickedUp(tenantId, pickupId, input: { driverName, vehicleNo, arrivedAt })` → status=picked_up.
- `markRecycled(tenantId, pickupId, input: { totalWeightKg, totalEprCreditKg, eprCertificateUrl })` → status=recycled; updates each log's disposalStatus=recycled + eprCreditKg.
- `getEprReport(tenantId, fy)` → returns EPR report for the year: total collected (kg) by category, total recycled, EPR credits earned, EPR credits traded (surplus) / needed (deficit) vs target (20% in 2024-25).
- `getEprCompliance(tenantId, fy)` → returns `{ target_kg, collected_kg, compliance_pct, deficit_kg, surplus_kg, partners: [{partnerId, name, recycled_kg}] }`.
- `getRecyclingPartners(tenantId)` → list of Supplier records with supplierType="recycler".

**3.2.6 `smart-home-service.ts` (~220 LOC)** — Smart home platform integration.
- `initiateRegistration(tenantId, input: { saleId?, serialId?, customerPhone, customerName, platform, productId?, serialNumber? })` → creates ElecSmartHomeRegistration with status=initiated; generates platformActivationUrl (deep link to Samsung SmartThings / LG ThinQ / etc.); generates QR code for customer to scan with their phone.
- `checkRegistrationStatus(tenantId, registrationId)` → polls platform API (or webhook) for status. Updates ElecSmartHomeRegistration.status.
- `getPlatformConfig(platform)` → returns deep link URL pattern + activation instructions text (e.g. for Samsung SmartThings: "1. Download SmartThings app 2. Tap +  3. Scan this QR  4. Confirm on app").
- `getCustomerRegistrations(tenantId, customerPhone)` → all smart home registrations for customer.
- `webhookHandler(tenantId, platform, payload, signature)` → platform confirms registration; updates status=registered or activated.

**3.2.7 `invoice-qr-service.ts` (~150 LOC)** — Invoice QR code generator.
- `generateQrForSale(tenantId, saleId)` → creates ElecInvoiceQr with random qrToken (32-char); generates QR PNG via `qrcode` library; uploads to S3 / cloud storage; returns qrImageUrl. The URL `https://app.mindstack.ai/electronics/inv/{qrToken}` opens a customer-facing web app (Phase 3: `/elec-invoice/[token]/page.tsx`).
- `getByToken(qrToken)` → returns the sale + product + warranty + service history + extended warranty offer (for customer web app).
- `trackScan(qrToken)` → increments scanCount + updates lastScannedAt.

**3.2.8 `online-order-service.ts` (~320 LOC)** — Online order intake from multiple channels.
- `pullFromAmazon(tenantId)` → polls Amazon SP-API for new orders (mock in dev: returns 3 sample orders); creates ElecOnlineOrder records.
- `pullFromFlipkart(tenantId)` → polls Flipkart Marketplace API.
- `pullFromOndc(tenantId)` → polls ONDC Beckn protocol.
- `pullFromOwnWebsite(tenantId)` → polls own website webhook (mock).
- `pullFromAsset(tenantId)` → pulls from ElecAssetOrder table (existing).
- `acceptOrder(tenantId, onlineOrderId)` → status=accepted; creates ElecSale (draft) + UniversalInvoice (draft) + links; sends acceptance to channel.
- `markPacked(tenantId, onlineOrderId, input: { trackingNumber, trackingCarrier })` → status=packed; updates tracking; sends tracking to channel.
- `markShipped(tenantId, onlineOrderId)` → status=shipped; sends ship confirmation to channel + customer WhatsApp.
- `markDelivered(tenantId, onlineOrderId)` → status=delivered; sends delivery confirmation to customer + asks for review.
- `cancelOrder(tenantId, onlineOrderId, reason)` → status=cancelled; cancels invoice; refunds payment; notifies channel + customer.
- `getOnlineOrders(tenantId, filter: { channel, status, dateRange, page, pageSize })` → paginated.
- `getOnlineOrderStats(tenantId, dateRange)` → by channel, by status, conversion rate, revenue.

**3.2.9 `brand-service-api-service.ts` (~280 LOC)** — Brand service center API (Samsung/LG/Whirlpool/Voltas).
- `registerBrandTicket(tenantId, input: { brandCode, serviceRequestId, customerName, customerPhone, productBrand, productModel, serialNumber, issueDescription })` → looks up ElecBrandServiceApiConfig for brandCode; calls brand API `POST /api/v1/service-tickets` (mock in dev); returns brandTicketNo. Creates ElecBrandServiceRequest.
- `checkBrandTicketStatus(tenantId, brandServiceRequestId)` → polls brand API; updates ElecBrandServiceRequest fields (brandTicketStatus, brandEngineerName, brandScheduledAt, brandResolvedAt).
- `syncAllBrandTickets(tenantId)` → for all ElecBrandServiceRequest with status=registered → checks status.
- `webhookHandler(tenantId, brandCode, payload, signature)` → brand updates ticket status; triggers notification to customer + owner.
- `getBrandServiceStats(tenantId, dateRange)` → tickets by brand, resolution time, warranty coverage rate, customer cost paid.

**3.2.10 `energy-savings-service.ts` (~180 LOC)** — Energy efficiency savings calculator.
- `calculateSavings(tenantId, input: { productId, comparisonProductId?, hoursPerDayUsage, daysPerYearUsage, electricityRate })` → looks up ElecProduct.specsJson for power_consumption (watts); computes annual kWh for product + comparison; computes annual savings in kWh + ₹; computes 5-year savings; computes payback period (price premium / annual savings). Creates ElecEnergySavingsCalc. Returns full breakdown.
- `getCalculationById(tenantId, calcId)` → returns stored calc.
- `getCalculationsForCustomer(tenantId, customerPhone)` → all calcs for this customer.
- `getDefaultElectricityRate(tenantId, state?)` → returns state-specific electricity rate (₹/kWh) — defaults to ₹8/kWh India avg.
- `getStarRatingComparison(tenantId, productId)` → for a product, shows 1-star vs 3-star vs 5-star annual kWh + ₹ savings (cross-references similar products in same category).

**3.2.11 `asset-listing-service.ts` (~250 LOC)** — ASSET catalog listing for electronics.
- `listProduct(tenantId, productId, input: { displayPrice?, displayMrp?, displayDiscountPct?, isFeatured?, isClickCollect?, isDelivery?, deliveryRadiusKm?, metaTitle?, metaDescription? })` → creates ElecAssetListing + calls existing AssetListing service to create the actual storefront listing; sets status=listed. Returns listing.
- `bulkListProducts(tenantId, productIds[], defaultConfig)` → batch list.
- `pauseListing(tenantId, listingId)` → status=paused (hidden from ASSET).
- `unpauseListing(tenantId, listingId)` → status=listed.
- `unlistProduct(tenantId, listingId)` → status=unlisted.
- `syncAnalytics(tenantId, listingId)` → pulls views/clicks/orders from AssetListing; updates ElecAssetListing analytics.
- `getListing(tenantId, productId)` → returns ElecAssetListing + linked AssetListing.
- `getListingAnalytics(tenantId, filter: { dateRange, productId, isFeatured })` → aggregate analytics.
- `getStorefrontPreview(tenantId)` → returns the ASSET storefront view (categories + featured products + recently listed).

**3.2.12 `bis-cert-service.ts` (~150 LOC)** — BIS CRS certificate tracking.
- `addCert(tenantId, input: { productId?, productBrand?, productModel?, certNumber, certStandard?, certIssuedAt?, certValidUntil?, certDocumentUrl?, certifyingLabName?, notes? })` → creates ElecBisCert.
- `listCerts(tenantId, filter: { productId, brand, validUntilRange, page, pageSize })` → paginated.
- `checkExpiry(tenantId, daysAhead=90)` → returns certs expiring in next N days; sends alert to owner.
- `sendExpiryAlert(tenantId, certId, daysBefore)` → WhatsApp / email alert.
- `getCertByProduct(tenantId, productId)` → certificate for product (if any).
- `getCertByNumber(tenantId, certNumber)` → cert detail.

**3.2.13 `bulk-wa-broadcast-service.ts` (~280 LOC)** — Bulk WhatsApp broadcast.
- `createBroadcast(tenantId, input: { broadcastName, targetSegment, messageTemplate, productIds?, campaignType, scheduledAt })` → creates ElecBulkWaBroadcast.
- `getSegmentCustomers(tenantId, segment)` → uses customer-crm-service + reports-service to compute target list:
  - `all_buyers`: all distinct customerPhone from ElecSale
  - `past_buyers_category_X`: filter ElecSale by ElecProduct.category=X
  - `amc_holders`: all customerPhone from ElecAmcContract with status=active
  - `warranty_expiring`: all customerPhone from ElecSale with warrantyEndDate in next 60 days + no extended warranty
  - `exchange_interested`: all customerPhone from ElecExchange with status=requested or valued
  - `custom_segment`: query provided (Phase 3: stored as a JSON query)
- `executeBroadcast(tenantId, broadcastId)` → calls whatsapp-service.ts to send template message to all target phones. Rate-limited (e.g. 100/hour to avoid WhatsApp ban). Updates sendCount.
- `processBroadcastResponses(tenantId, broadcastId)` → polls WhatsApp for inbound responses (clicks, replies); updates readCount, clickCount, orderCount.
- `cancelBroadcast(tenantId, broadcastId, reason)` → status=cancelled.
- `getBroadcastStats(tenantId, broadcastId)` → returns full funnel (sent → delivered → read → clicked → ordered → revenue).
- `getBroadcastHistory(tenantId, filter: { campaignType, status, dateRange })` → paginated.

### 3.3 API route specs (under `src/app/api/v1/electronics/`)

```
# EMI partner (Bajaj/HDFC/TVS/IDFC)
POST   /api/v1/electronics/emi-partners                    → create partner config
GET    /api/v1/electronics/emi-partners                    → list (filter: partnerCode, isActive)
PATCH  /api/v1/electronics/emi-partners/[id]               → update config
POST   /api/v1/electronics/emi-partners/[id]/sync-rates    → syncRateCard

# EMI applications
POST   /api/v1/electronics/emi-applications/check-preapproved → checkPreApproved (body: {partnerCode, customerPhone, amount})
POST   /api/v1/electronics/emi-applications                → createLoan (body: {partnerCode, saleId?, customerName, customerPhone, customerPan?, amount, tenureMonths})
GET    /api/v1/electronics/emi-applications                → list (filter: partnerId, status, dateRange)
GET    /api/v1/electronics/emi-applications/[id]            → detail
POST   /api/v1/electronics/emi-applications/[id]/check-status → checkStatus
POST   /api/v1/electronics/emi-applications/webhook         → webhookHandler (Bajaj/HDFC webhook receiver)

# Extended warranty partner (Onsitego/GoWarranty/CoverFox)
POST   /api/v1/electronics/ext-warranty-partners            → create partner config
GET    /api/v1/electronics/ext-warranty-partners            → list
PATCH  /api/v1/electronics/ext-warranty-partners/[id]       → update
POST   /api/v1/electronics/ext-warranty-partners/[id]/sync-plans → getPlanCatalog sync

# Extended warranty sales
GET    /api/v1/electronics/ext-warranty-plans              → getPlanCatalog (query: productId)
POST   /api/v1/electronics/ext-warranty-sales               → createPolicy (body: {partnerCode, saleId?, productId, customerName, customerPhone, customerEmail, planMonths, planPrice, coverage})
GET    /api/v1/electronics/ext-warranty-sales               → list (filter: partnerId, status, dateRange)
GET    /api/v1/electronics/ext-warranty-sales/[id]           → detail
POST   /api/v1/electronics/ext-warranty-sales/[id]/check-status → checkPolicyStatus
POST   /api/v1/electronics/ext-warranty-sales/[id]/claim     → fileClaim (body: claimDetails)
POST   /api/v1/electronics/ext-warranty-sales/webhook        → webhookHandler (partner webhook receiver)
GET    /api/v1/electronics/ext-warranty-sales/commission-report → getCommissionReport (query: dateRange)

# E-waste EPR
POST   /api/v1/electronics/ewaste                          → logEwaste
GET    /api/v1/electronics/ewaste                          → list (filter: category, disposalStatus, dateRange, page, pageSize)
GET    /api/v1/electronics/ewaste/[id]                     → detail
POST   /api/v1/electronics/ewaste/pickups                  → schedulePickup
POST   /api/v1/electronics/ewaste/pickups/[id]/picked-up    → markPickedUp
POST   /api/v1/electronics/ewaste/pickups/[id]/recycled     → markRecycled
GET    /api/v1/electronics/ewaste/epr-report               → getEprReport (query: fy)
GET    /api/v1/electronics/ewaste/epr-compliance           → getEprCompliance (query: fy)
GET    /api/v1/electronics/ewaste/recycling-partners        → getRecyclingPartners

# Smart home
POST   /api/v1/electronics/smart-home/initiate             → initiateRegistration
GET    /api/v1/electronics/smart-home/[id]                  → detail
POST   /api/v1/electronics/smart-home/[id]/check-status    → checkRegistrationStatus
GET    /api/v1/electronics/smart-home/platform-config        → getPlatformConfig (query: platform)
GET    /api/v1/electronics/smart-home/by-customer            → getCustomerRegistrations (query: customerPhone)
POST   /api/v1/electronics/smart-home/webhook               → webhookHandler (platform webhook)

# Invoice QR
POST   /api/v1/electronics/invoice-qr/generate              → generateQrForSale (body: saleId)
GET    /api/v1/electronics/invoice-qr/by-token              → getByToken (query: qrToken)  [PUBLIC — no auth]
POST   /api/v1/electronics/invoice-qr/track-scan            → trackScan (body: qrToken)
GET    /api/v1/electronics/invoice-qr/list                  → list QRs (filter: dateRange)

# Online orders
POST   /api/v1/electronics/online-orders/pull-amazon        → pullFromAmazon
POST   /api/v1/electronics/online-orders/pull-flipkart       → pullFromFlipkart
POST   /api/v1/electronics/online-orders/pull-ondc          → pullFromOndc
POST   /api/v1/electronics/online-orders/pull-website       → pullFromOwnWebsite
POST   /api/v1/electronics/online-orders/pull-asset         → pullFromAsset
GET    /api/v1/electronics/online-orders                    → list (filter: channel, status, dateRange)
GET    /api/v1/electronics/online-orders/[id]               → detail
POST   /api/v1/electronics/online-orders/[id]/accept        → acceptOrder
POST   /api/v1/electronics/online-orders/[id]/pack          → markPacked (body: trackingNumber, trackingCarrier)
POST   /api/v1/electronics/online-orders/[id]/ship           → markShipped
POST   /api/v1/electronics/online-orders/[id]/deliver        → markDelivered
POST   /api/v1/electronics/online-orders/[id]/cancel        → cancelOrder (body: reason)
GET    /api/v1/electronics/online-orders/stats               → getOnlineOrderStats (query: dateRange)

# Brand service API
POST   /api/v1/electronics/brand-service-config             → create config
GET    /api/v1/electronics/brand-service-config             → list (filter: brandCode, isActive)
PATCH  /api/v1/electronics/brand-service-config/[id]         → update
POST   /api/v1/electronics/brand-service-requests/register  → registerBrandTicket (body: {brandCode, serviceRequestId, customerName, customerPhone, productBrand, productModel, serialNumber, issueDescription})
GET    /api/v1/electronics/brand-service-requests            → list (filter: brandConfigId, status, dateRange)
GET    /api/v1/electronics/brand-service-requests/[id]      → detail
POST   /api/v1/electronics/brand-service-requests/[id]/check-status → checkBrandTicketStatus
POST   /api/v1/electronics/brand-service-requests/sync-all   → syncAllBrandTickets
POST   /api/v1/electronics/brand-service-requests/webhook    → webhookHandler
GET    /api/v1/electronics/brand-service-requests/stats      → getBrandServiceStats

# Energy savings
POST   /api/v1/electronics/energy-savings/calculate         → calculateSavings
GET    /api/v1/electronics/energy-savings/[id]               → getCalculationById
GET    /api/v1/electronics/energy-savings/by-customer        → getCalculationsForCustomer (query: customerPhone)
GET    /api/v1/electronics/energy-savings/electricity-rate   → getDefaultElectricityRate (query: state)
GET    /api/v1/electronics/energy-savings/star-comparison    → getStarRatingComparison (query: productId)

# ASSET listing
POST   /api/v1/electronics/asset-listings                   → listProduct
POST   /api/v1/electronics/asset-listings/bulk              → bulkListProducts
POST   /api/v1/electronics/asset-listings/[id]/pause        → pauseListing
POST   /api/v1/electronics/asset-listings/[id]/unpause      → unpauseListing
DELETE /api/v1/electronics/asset-listings/[id]               → unlistProduct
POST   /api/v1/electronics/asset-listings/[id]/sync-analytics → syncAnalytics
GET    /api/v1/electronics/asset-listings                    → list (filter: status, isFeatured, page, pageSize)
GET    /api/v1/electronics/asset-listings/[id]               → detail
GET    /api/v1/electronics/asset-listings/analytics          → getListingAnalytics (query: dateRange)
GET    /api/v1/electronics/asset-listings/storefront-preview → getStorefrontPreview

# BIS cert
POST   /api/v1/electronics/bis-certs                       → addCert
GET    /api/v1/electronics/bis-certs                       → list (filter: productId, brand, validUntilRange, page, pageSize)
GET    /api/v1/electronics/bis-certs/[id]                   → detail
GET    /api/v1/electronics/bis-certs/expiry-check           → checkExpiry (query: daysAhead)
POST   /api/v1/electronics/bis-certs/[id]/send-alert        → sendExpiryAlert (body: daysBefore)
GET    /api/v1/electronics/bis-certs/by-product            → getCertByProduct (query: productId)
GET    /api/v1/electronics/bis-certs/by-number              → getCertByNumber (query: certNumber)

# Bulk WhatsApp broadcast
POST   /api/v1/electronics/bulk-wa-broadcasts               → createBroadcast
GET    /api/v1/electronics/bulk-wa-broadcasts                → list (filter: campaignType, status, dateRange)
GET    /api/v1/electronics/bulk-wa-broadcasts/[id]           → detail
POST   /api/v1/electronics/bulk-wa-broadcasts/[id]/execute   → executeBroadcast
POST   /api/v1/electronics/bulk-wa-broadcasts/[id]/process-responses → processBroadcastResponses
POST   /api/v1/electronics/bulk-wa-broadcasts/[id]/cancel    → cancelBroadcast
GET    /api/v1/electronics/bulk-wa-broadcasts/[id]/stats     → getBroadcastStats
GET    /api/v1/electronics/bulk-wa-broadcasts/history         → getBroadcastHistory
GET    /api/v1/electronics/bulk-wa-broadcasts/segment-preview → getSegmentCustomers preview (query: segment)
```

**Total Phase 3: ~55 new API routes.**

### 3.4 Dashboard tab additions

6 new sub-tabs:

22. **EMI Applications** — partner config (Bajaj/HDFC/TVS), check-preapproved tool (enter phone+amount → response), list of applications with status (initiated/pre_approved/approved/disbursed/rejected), commission earned report
23. **Extended Warranty** — partner config (Onsitego/GoWarranty/CoverFox/Dealer-Direct), plan catalog viewer (per product), sell extended warranty at counter (select sale + plan + customer), list of policy sales, claim tracker, commission report
24. **E-waste** — log e-waste item (from exchange/repair/recall/manual), schedule pickup (select recycling partner + date), track pickup status, EPR compliance dashboard (target vs collected vs recycled vs credits), EPR report download
25. **Brand Service Center** — config per brand (Samsung/LG/Whirlpool/Voltas), register service ticket with brand, list brand tickets, sync status, brand service stats (resolution time + warranty coverage)
26. **Online Orders** — channel selector (Amazon/Flipkart/ONDC/own/ASSET), pull new orders button, list with status pipeline (new→accepted→packed→shipped→delivered), accept+pack+ship+deliver buttons, cancel, stats by channel
27. **ASSET Catalog + Compliances** — combined: list products to ASSET (bulk), pause/unpause, analytics (views/clicks/orders), storefront preview; BIS cert tracker (per product, expiry alerts); smart home registrations (initiate + status); energy savings calculator (customer-facing tool)

Plus a new customer-facing web app (public, no auth) at `/elec-invoice/[token]/page.tsx`:
- Header: dealer name + logo
- Sale summary: invoice number + date + product + serial + warranty dates + price
- Digital warranty card: brand + model + serial + warranty start + end + terms + exclusions
- Service history: list of past ElecServiceRequest for this serial
- Extended warranty offer: 30 days before warranty end → CTA "Extend 2 years for ₹2,500"
- AMC offer: if applicable → CTA "Buy AMC for ₹3,500"
- Raise service request button → opens WhatsApp chat with dealer pre-filled message
- Energy savings calculator (if appliance): "5-star saves ₹X/year vs 3-star"
- Smart home activation (if IoT product): "Activate on Samsung SmartThings" with QR code
- Scan tracking: increments ElecInvoiceQr.scanCount

### 3.5 Testing requirements (`tests/phase3-elec-premium.test.ts`, ~600 LOC, ≥15 test cases)

```
1. Bajaj Finserv EMI:
   - checkPreApproved for known test phone + amount ₹50,000 → returns isPreApproved=true + preApprovedAmount=₹3,00,000 + ratePct=12 (mock)
   - checkPreApproved for unknown phone → isPreApproved=false
   - createLoan with pre-approved customer → returns partnerApplicationNo + status=approved
   - checkStatus → status=disbursed (mock webhook)
   - webhookHandler verifies signature → updates application status
   - syncRateCard updates ElecEmiPartner.rateCardJson
   - commissionPct=0.75% → commissionAmount = ₹50,000 × 0.0075 = ₹375
   ✓

2. HDFC EMI:
   - Similar flow as Bajaj
   - checkPreApproved returns HDFC pre-approved offers (mock)
   - createLoan with different rate
   ✓

3. Onsitego extended warranty:
   - getPlanCatalog for Samsung AC (price ₹45,000) → returns 12-month at 6% = ₹2,700, 24-month at 9% = ₹4,050, 36-month at 12% = ₹5,400
   - createPolicy with sale + 24-month plan + customer details → returns partnerPolicyNo + partnerPolicyPdfUrl
   - checkPolicyStatus → status=active
   - fileClaim with claim details → claim registered
   - webhookHandler receives policy_issued event → updates status
   - getCommissionReport for dateRange → commission = ₹4,050 × 10% = ₹405
   ✓

4. GoWarranty:
   - Similar flow as Onsitego
   - Different plan structure (monthly vs annual)
   ✓

5. E-waste EPR:
   - logEwaste from an exchange (old Samsung 32" LED → category=TV, weightKg=8) → creates ElecEwasteLog
   - logEwaste from a repair (old AC compressor replaced → category=AC) → creates ElecEwasteLog
   - schedulePickup with recyclingPartnerId + pickupDate + ewasteLogIds=[5 logs] → creates ElecEwastePickup
   - markPickedUp with driverName + vehicleNo → status=picked_up
   - markRecycled with totalWeightKg=40 + totalEprCreditKg=40 + eprCertificateUrl → status=recycled; each log gets eprCreditKg=8
   - getEprReport for FY 2024-25 → total collected 100 kg by category, recycled 80 kg, EPR credits earned 80 kg, target 20% × sales 2023-24 (= say 500 kg) = 100 kg target → compliance 80%
   - getEprCompliance → returns target_kg=100, collected_kg=80, compliance_pct=80%, deficit_kg=20
   ✓

6. Smart home registration:
   - initiateRegistration for Samsung AC (smart) + customerPhone → creates ElecSmartHomeRegistration with platformActivationUrl (deep link to SmartThings) + QR code
   - checkRegistrationStatus after customer scans QR → status=registered
   - getPlatformConfig("SamsungSmartThings") returns URL pattern + instructions
   - webhookHandler for "registered" event → updates status
   - getCustomerRegistrations returns all registrations for customer
   ✓

7. Invoice QR:
   - generateQrForSale for sale → creates ElecInvoiceQr with qrToken (32-char) + qrImageUrl (PNG)
   - getByToken with valid qrToken (no auth required) → returns sale + product + warranty + service history + extended warranty offer
   - getByToken with invalid token → 404
   - trackScan increments scanCount + updates lastScannedAt
   - public customer web app renders correctly (Agent Browser test: open /elec-invoice/[token] → see digital warranty card + service history + CTA buttons)
   ✓

8. Online orders:
   - pullFromAmazon returns 3 mock orders → creates 3 ElecOnlineOrder records with channel=amazon + channelOrderId=AMZ-XXX
   - acceptOrder → creates ElecSale + UniversalInvoice + links; sends acceptance (mock)
   - markPacked with trackingNumber + carrier → status=packed
   - markShipped → status=shipped; sends ship confirmation
   - markDelivered → status=delivered; sends delivery confirmation + asks for review
   - cancelOrder with reason → status=cancelled; cancels invoice; refunds
   - pullFromFlipkart + pullFromOndc + pullFromAsset work the same way
   - getOnlineOrderStats by channel returns conversion rate + revenue
   ✓

9. Brand service center (Samsung):
   - registerBrandTicket for a Samsung AC warranty claim → calls Samsung mock API → returns brandTicketNo=SAM-SVC-12345
   - checkBrandTicketStatus → brandTicketStatus=assigned, brandEngineerName="Ramesh"
   - syncAllBrandTickets → updates all registered tickets
   - webhookHandler for "resolved" event → updates status + brandResolvedAt
   - getBrandServiceStats → 50 tickets, 80% warranty covered, avg resolution 48h
   ✓

10. LG + Whirlpool + Voltas brand APIs:
   - Same flow as Samsung
   - Different API configs per brand
   ✓

11. Energy savings calculator:
   - calculateSavings for Voltas 5-star AC (1450W) vs 3-star AC (1850W) + 8h/day + 120 days/year + ₹8/kWh
   - product annual kWh = 1450W × 8h × 120 / 1000 = 1392 kWh
   - comparison annual kWh = 1850W × 8h × 120 / 1000 = 1776 kWh
   - annual savings = 384 kWh × ₹8 = ₹3,072
   - 5-year savings = ₹15,360
   - paybackYears = price_premium / annual_savings = ₹5,000 / ₹3,072 = 1.63 years
   - getStarRatingComparison for Voltas AC shows 1-star vs 3-star vs 5-star annual kWh + ₹ savings
   - customer-facing tool on invoice QR app displays energy savings
   ✓

12. ASSET listing:
   - listProduct for Samsung Galaxy S24 with displayPrice=₹1,20,000 + isFeatured=true → creates ElecAssetListing + AssetListing; status=listed
   - bulkListProducts for 10 products → 10 listings
   - pauseListing → hidden from ASSET (status=paused)
   - unpauseListing → status=listed
   - unlistProduct → status=unlisted
   - syncAnalytics pulls 100 views + 20 clicks + 5 orders for a listing → updates analytics
   - getListingAnalytics returns aggregated metrics + conversion rate
   - getStorefrontPreview returns categories + featured + recent
   ✓

13. BIS cert tracking:
   - addCert for Samsung Galaxy S24 with certNumber=BIS-CRS-XX-12345 + certValidUntil=2026-12-31 → creates ElecBisCert
   - listCerts filter by productBrand=Samsung → returns 5 certs
   - checkExpiry(90 days) → returns 1 cert expiring in next 90 days
   - sendExpiryAlert for that cert → WhatsApp to owner
   - getCertByProduct → returns cert for product
   - getCertByNumber → cert detail
   ✓

14. Bulk WhatsApp broadcast:
   - createBroadcast for segment="past_buyers_category_AC" + messageTemplate="AC service offer" + productIds=[service SKU] + scheduledAt=now
   - getSegmentCustomers returns 500 phones
   - executeBroadcast sends to 500 (rate-limited 100/hour) → sendCount=500
   - simulate delivered=450, read=300, clicked=50, ordered=10, revenue=₹19,990
   - getBroadcastStats returns full funnel
   - cancelBroadcast before send → status=cancelled
   ✓

15. End-to-end customer journey:
   - Customer buys Samsung AC (5-star) on EMI (Bajaj no-cost) at counter
   - Sale created + UniversalInvoice (with e-invoice IRN) + serial tracked + warranty card uploaded + VLM OCR extracts fields
   - Installation scheduled + technician assigned + completed → ElecServiceRequest auto-closed with rating
   - Invoice QR generated → customer scans → sees digital warranty card + service history + extended warranty offer + smart home activation (Samsung SmartThings)
   - 30 days before warranty end → WhatsApp nudge "extend 2 years for ₹2,500"
   - Customer replies YES → owner calls → Onsitego policy created → commission earned
   - Customer also buys AMC at counter (₹3,500) → 11 months later → AMC renewal nudge → renewed → revenue ₹7,000 over 2 years
   - Customer's old AC exchanged → e-waste log created → scheduled for recycling pickup → EPR credit earned
   - Customer receives ASSET catalog → orders accessories online → ElecOnlineOrder via ASSET channel → delivered → review captured
   - Customer becomes Gold tier (₹2L+ spent) → 1.5x loyalty points → priority service
   - Diwali broadcast → customer gets AC service offer → books service → AI routes to best technician → service completed → review captured → Google review push
   ✓
```

### 3.6 Acceptance criteria

- [ ] Bajaj Finserv EMI partner API: check pre-approved, create loan, webhook, commission
- [ ] HDFC EMI partner API: same flow
- [ ] Onsitego extended warranty API: plan catalog, create policy, claim, commission
- [ ] GoWarranty extended warranty API: same flow
- [ ] E-waste EPR: log, schedule pickup, mark recycled, EPR report, compliance %, EPR credits
- [ ] Smart home: initiate registration, status check, webhook, customer QR scan flow
- [ ] Invoice QR: generate, public token-lookup, scan tracking, customer web app (digital warranty card + service history + extended warranty offer + smart home activation + service request)
- [ ] Online orders: pull from Amazon/Flipkart/ONDC/own website/ASSET, accept/pack/ship/deliver/cancel, stats
- [ ] Brand service center (Samsung/LG/Whirlpool/Voltas): register ticket, check status, sync, webhook
- [ ] Energy savings calculator: star-rating comparison, 5-year savings, payback period, customer-facing tool
- [ ] ASSET listing: bulk list, pause/unpause, analytics, storefront preview
- [ ] BIS cert tracking: add, list, expiry alerts, by-product lookup
- [ ] Bulk WhatsApp broadcast: segment targeting, rate-limited send, response processing, stats
- [ ] End-to-end customer journey test passes
- [ ] 15+ test cases pass
- [ ] Phase 1 + Phase 2 regression check (all earlier tests pass)
- [ ] Lint clean + dev server healthy + Agent Browser self-verify on all new tabs + customer web app

### 3.7 Estimated LOC for Phase 3: ~5,500

- Schema additions (13 new models): ~600
- 13 lib files: ~2,500
- 55 API routes: ~1,800
- 6 new dashboard sub-tabs + 1 customer web app: ~1,000
- Test file: ~600

---

## SUMMARY — TOTAL ESTIMATED LOC ACROSS ALL 3 PHASES: ~16,000

| Component | Phase 1 | Phase 2 | Phase 3 | Total |
|---|---|---|---|---|
| Prisma schema additions | 550 | 450 | 600 | 1,600 |
| Lib files (count / LOC) | 14 / 2,300 | 11 / 2,500 | 13 / 2,500 | 38 / 7,300 |
| API routes (count / LOC) | 55 / 1,200 | 45 / 1,500 | 55 / 1,800 | 155 / 4,500 |
| Dashboard tabs (count / LOC) | 12 / 750 | 6 / 1,000 | 6 + 1 web app / 1,000 | 24 + 1 web app / 2,750 |
| Test files (count / LOC) | 1 / 450 | 1 / 550 | 1 / 600 | 3 / 1,600 |
| **Total LOC** | **~5,000** | **~5,500** | **~5,500** | **~16,000** |

### Build order (strictly sequential — each phase depends on the previous)

1. **Phase 1 (Weeks 1-6)**: Serial + Warranty + Service Core
   - Schema additions (extend ElecProduct/ElecSale/ElecServiceRequest + new models: ElecSerial, ElecWarrantyCard, ElecTechnician, ElecServiceAssignment, ElecServiceVisit, ElecInstallBooking, ElecExchange, ElecAmcContract, ElecBranch, ElecEmiScheme) → `bun run db:push`
   - 14 lib files under `src/lib/elec-erp/`
   - 55 API routes under `src/app/api/v1/electronics/`
   - 12 new dashboard sub-tabs (extend existing `electronics-tab.tsx`)
   - `tests/phase1-elec-erp.test.ts` — 13 test cases
   - Verify all tests pass + lint clean + dev server healthy + Agent Browser self-verify

2. **Phase 2 (Weeks 7-12)**: After-Sales + CRM + AI
   - Schema additions (10 new models: ElecAiWarrantyCardOcr, ElecAiExchangeValuation, ElecAiServiceRouting, ElecAiProductCompare, ElecAiSubstituteRecommend, ElecWarrantyLookupLog, ElecExtWarrantyNudge, ElecAmcRenewalNudge, ElecAiVoiceBill, ElecFestivalBroadcast, ElecReview, ElecLoyaltyCard, ElecLoyaltyTxn, ElecCustomerLtv) → `bun run db:push`
   - 11 lib files under `src/lib/elec-erp/`
   - 45 API routes under `src/app/api/v1/electronics/`
   - 6 new dashboard sub-tabs
   - `tests/phase2-elec-ai.test.ts` — 14 test cases
   - Verify all tests pass + Phase 1 regression check + lint clean + dev server healthy + Agent Browser self-verify

3. **Phase 3 (Weeks 13-20)**: Premium + E-commerce + Integrations
   - Schema additions (13 new models: ElecEmiPartner, ElecEmiApplication, ElecExtWarrantyPartner, ElecExtWarrantySale, ElecEwasteLog, ElecEwastePickup, ElecSmartHomeRegistration, ElecInvoiceQr, ElecOnlineOrder, ElecBrandServiceApiConfig, ElecBrandServiceRequest, ElecEnergySavingsCalc, ElecAssetListing, ElecAssetOrder, ElecBisCert, ElecBulkWaBroadcast) → `bun run db:push`
   - 13 lib files under `src/lib/elec-erp/`
   - 55 API routes under `src/app/api/v1/electronics/`
   - 6 new dashboard sub-tabs + 1 public customer web app `/elec-invoice/[token]/page.tsx`
   - `tests/phase3-elec-premium.test.ts` — 15 test cases
   - Verify all tests pass + Phase 1+2 regression check + lint clean + dev server healthy + Agent Browser self-verify

### Cron jobs needed (added to existing cron infrastructure)

```
* * * * *   POST /api/v1/electronics/install-bookings/[id]/eta           # ETA polling (optional — uses lat/long)
0 6 * * *   POST /api/v1/electronics/ext-warranty-nudges/bulk-send        # daily warranty nudge send
0 7 * * *   POST /api/v1/electronics/amc-renewal-nudges/bulk-send        # daily AMC renewal nudge send
0 8 * * *   POST /api/v1/electronics/ext-warranty-nudges/process-responses # daily nudge response poll
0 8 * * *   POST /api/v1/electronics/amc-renewal-nudges/process-responses  # daily AMC response poll
0 1 * * *   POST /api/v1/electronics/warranty-cards/ocr-bulk              # nightly warranty OCR processing (50 at a time)
0 1 * * *   POST /api/v1/electronics/bis-certs/expiry-check               # nightly BIS cert expiry check
0 2 * * *   POST /api/v1/electronics/loyalty/expire-old                   # nightly point expiration
0 2 * * *   POST /api/v1/electronics/online-orders/pull-amazon            # nightly Amazon order pull
0 2 * * *   POST /api/v1/electronics/online-orders/pull-flipkart          # nightly Flipkart order pull
0 2 * * *   POST /api/v1/electronics/online-orders/pull-ondc              # nightly ONDC order pull
0 3 * * *   POST /api/v1/electronics/amc/expire-old                       # nightly AMC expiry sweep
0 3 * * *   POST /api/v1/electronics/exchanges/expire-old                 # nightly exchange expiry sweep
0 4 * * *   POST /api/v1/electronics/asset-listings/sync-analytics         # nightly ASSET analytics sync
0 4 * * *   POST /api/v1/electronics/brand-service-requests/sync-all       # nightly brand service ticket sync
0 5 * * *   POST /api/v1/electronics/customers/ltv-recompute               # nightly LTV recompute (top customers only)
0 0 * * 1   POST /api/v1/electronics/ewaste/epr-report                    # weekly EPR report generation
0 0 * * 1   POST /api/v1/electronics/bulk-wa-broadcasts/process-responses  # weekly broadcast response processing
```

### Environment variables needed (new for Electronics ERP)

```bash
# Z.AI models (reuse existing)
WARRANTY_OCR_LLM_MODEL=glm-4.5v  # VLM for warranty card OCR
EXCHANGE_VALUATION_LLM_MODEL=glm-4.5v  # VLM for old product valuation
SERVICE_ROUTING_LLM_MODEL=glm-4-flash  # LLM for technician routing
PRODUCT_COMPARE_LLM_MODEL=glm-4-flash  # LLM for product comparison
SUBSTITUTE_LLM_MODEL=glm-4-flash  # LLM for substitute recommendation
VOICE_BILL_ASR_MODEL=paraformer-realtime-v2  # ASR for voice billing
VOICE_BILL_LLM_MODEL=glm-4-flash  # LLM for transcript parsing

# Bajaj Finserv EMI partner API (mock in dev)
BAJAJ_FINSERV_API_BASE_URL=https://api.bajajfinserv.in/v1
BAJAJ_FINSERV_MERCHANT_ID=
BAJAJ_FINSERV_API_KEY=
BAJAJ_FINSERV_API_SECRET=
BAJAJ_FINSERV_WEBHOOK_SECRET=

# HDFC EMI partner API (mock in dev)
HDFC_EMI_API_BASE_URL=https://api.hdfcbank.com/emi/v1
HDFC_EMI_MERCHANT_ID=
HDFC_EMI_API_KEY=
HDFC_EMI_API_SECRET=

# TVS Credit EMI partner API (mock in dev)
TVS_CREDIT_API_BASE_URL=https://api.tvscredit.com/v1
TVS_CREDIT_MERCHANT_ID=
TVS_CREDIT_API_KEY=

# IDFC First EMI partner API (mock in dev)
IDFC_FIRST_API_BASE_URL=https://api.idfcfirstbank.com/v1
IDFC_FIRST_MERCHANT_ID=
IDFC_FIRST_API_KEY=

# Onsitego extended warranty API (mock in dev)
ONSITEGO_API_BASE_URL=https://api.onsitego.com/v1
ONSITEGO_MERCHANT_ID=
ONSITEGO_API_KEY=
ONSITEGO_API_SECRET=
ONSITEGO_WEBHOOK_SECRET=

# GoWarranty extended warranty API (mock in dev)
GOWARRANTY_API_BASE_URL=https://api.gowarranty.com/v1
GOWARRANTY_MERCHANT_ID=
GOWARRANTY_API_KEY=
GOWARRANTY_API_SECRET=
GOWARRANTY_WEBHOOK_SECRET=

# Brand service center APIs (mock in dev)
SAMSUNG_SERVICE_API_BASE_URL=https://api.samsung.com/in/service/v1
SAMSUNG_DEALER_CODE=
SAMSUNG_API_KEY=
SAMSUNG_API_SECRET=

LG_SERVICE_API_BASE_URL=https://api.lg.com/in/service/v1
LG_DEALER_CODE=
LG_API_KEY=

WHIRLPOOL_SERVICE_API_BASE_URL=https://api.whirlpool.com/in/service/v1
WHIRLPOOL_DEALER_CODE=
WHIRLPOOL_API_KEY=

VOLTAS_SERVICE_API_BASE_URL=https://api.voltas.com/in/service/v1
VOLTAS_DEALER_CODE=
VOLTAS_API_KEY=

# Smart home platforms (deep links — no API key needed for activation)
SAMSUNG_SMARTTHINGS_ACTIVATE_URL=https://www.smartthings.com/activate
LG_THINQ_ACTIVATE_URL=https://www.lg.com/thinq/activate
APPLE_HOMEKIT_ACTIVATE_URL=https://www.apple.com/home-app/activate
AMAZON_ALEXA_ACTIVATE_URL=https://alexa.amazon.com/activate
GOOGLE_HOME_ACTIVATE_URL=https://home.google.com/activate
MI_HOME_ACTIVATE_URL=https://mi-home-app.com/activate

# Amazon SP-API (mock in dev)
AMAZON_SP_API_REFRESH_TOKEN=
AMAZON_SP_API_LWA_APP_ID=
AMAZON_SP_API_LWA_APP_SECRET=
AMAZON_SP_API_AWS_ACCESS_KEY=
AMAZON_SP_API_AWS_SECRET_KEY=
AMAZON_SP_API_ROLE_ARN=

# Flipkart Marketplace API (mock in dev)
FLIPKART_API_BASE_URL=https://api.flipkart.com/sellers/v2
FLIPKART_API_KEY=
FLIPKART_API_SECRET=

# ONDC Beckn (mock in dev)
ONDC_BAP_ID=
ONDC_BAP_URI=
ONDC_BPP_ID=
ONDC_REGISTRY_URL=https://registry.ondc.org/

# CPCB EPR portal (for EPR report submission — mock in dev)
CPCB_EPR_API_URL=https://epr.cpcb.gov.in/api/v1
CPCB_EPR_API_KEY=

# BIS portal (for cert verification — mock in dev)
BIS_PORTAL_API_URL=https://www.bis.gov.in/api/v1
BIS_PORTAL_API_KEY=

# State electricity rates (per kWh — for energy savings calc)
STATE_ELECTRICITY_RATES_FILE=src/lib/elec-erp/state-electricity-rates.json
# Default India avg: ₹8/kWh
DEFAULT_ELECTRICITY_RATE_INR=8.0

# BEE star rating power consumption table (default watts by category + star)
BEE_POWER_TABLE_FILE=src/lib/elec-erp/bee-power-table.json

# WhatsApp catalog (reuse existing whatsapp-service.ts)
WHATSAPP_CATALOG_SYNC_INTERVAL_HOURS=24
```

### ASSET mobile app integration notes

- Electronics tenant with `subType` set appears on ASSET as "Local Electronics Store" (with sub-type `multi_brand_retail` / `mobile_accessories_retail` / `appliance_authorized_dealer`).
- Storefront auto-generated from active `ElecAssetListing` records (Phase 3).
- Categories from `ElecProduct.category` (Mobile, Laptop, TV, AC, Refrigerator, Washing Machine, etc.) drive the storefront navigation.
- ASSET consumer can:
  1. Browse the catalog (search + filter by brand, category, price, energy rating)
  2. View detailed specs (screen, processor, RAM, energy rating, dimensions, warranty)
  3. Compare two products side-by-side (uses `product-compare-service`)
  4. Add to cart (B2C) / request quote (B2B)
  5. Place order (creates `ElecAssetOrder` → `ElecOnlineOrder` → owner notified)
  6. Pay via UPI (Razorpay/Cashfree) — supports EMI options via Bajaj/HDFC partner API
  7. Track order (real-time status via WebSocket)
  8. Rate + review after delivery (uses `review-service`)
  9. Book installation slot (if applicable — large appliances; uses `install-service`)
  10. Request exchange (upload old product photo → AI valuation via `exchange-valuation-service`)
  11. Scan invoice QR → opens customer web app (`/elec-invoice/[token]`) with digital warranty card + service history + extended warranty offer + smart home activation
  12. Raise service request (chatbot-driven → uses `service-routing-service`)
  13. Compute energy savings (uses `energy-savings-service` — for appliance customers)
- Electronics owner can:
  1. Broadcast promotions / new product launches / festival offers via existing AssetPromotion system (free for followers, paid for non-followers) — uses `festival-broadcast-service` + `bulk-wa-broadcast-service`
  2. Respond to consumer reviews (uses `review-service.respondToReview`)
  3. View storefront analytics (views, clicks, add-to-carts, orders, conversion rate) — uses `asset-listing-service`

### Regulatory compliance notes

- **GST**: Reuse `kirana-gst.ts` — HSN/SAC per product (8517 phones, 8471 laptops, 8528 TVs, 8418 fridges, 8415 ACs, 8450 washing machines, 8516 microwaves, 8518 audio, 8525 cameras, 8508 vacuums, 8421 water purifiers), intra/inter-state split, e-invoice for B2B ≥ ₹5cr (electronics retailers crossing ₹5cr need to onboard), e-way bill for consignment ≥ ₹50K (electronics retailers regularly hit for ACs/TVs/laptops).
- **BIS CRS**: 80+ product categories mandatory (laptops, mobiles, batteries, adapters, USB scanners, household adapters, microwave ovens, ACs, refrigerators, washing machines, TVs, audio, power banks, smart watches). Phase 3 `bis-cert-service` tracks per-product certificate validity + expiry alerts.
- **E-waste EPR**: Targets 15% (2023-24), 20% (2024-25), 20% (2025-26 onwards) → 70% by 2026. Phase 3 `ewaste-service` tracks items collected + recycled + EPR credits; generates CPCB-format EPR report; alerts on deficit vs target.
- **BEE Star Rating**: Mandatory for ACs, refrigerators, washing machines, TVs, water heaters, ceiling fans. Display label on catalog + invoice. Phase 3 `energy-savings-service` calculates electricity cost savings from 5-star vs 3-star.
- **DPDP Act 2023**: Consent capture at point of sale (customer must consent to phone + email + address + delivery details storage); handle erasure requests (de-link warranty from name on request); 72h breach notification. Reuse existing CustomerDataRequest flow.
- **IRDAI Extended Warranty**: Choose between insurance-backed (Onsitego/GoWarranty/CoverFox, regulated by IRDAI Use-and-File 2024) or service contract (dealer-direct, regulated by Consumer Protection Act 2019). Phase 3 supports both.
- **Consumer Protection Act 2019 + E-commerce Rules 2020**: Display seller name, address, GSTIN, contact, return/refund policy on ASSET storefront; grievance officer (existing kirana flow); no dark patterns.
- **USB-C mandate**: BIS mandated USB-C on smartphones (March 2025), tablets (March 2026), laptops (end 2025). Inventory clearance mechanism for pre-USB-C stock — `reorder-check` should flag non-USB-C mobiles as "clearance" (low reorder level).
- **Right to Repair framework (2023)**: 4 sectors covered (consumer durables + electronic devices + automobiles + farming equipment). Retailers can offer repair services for brands not their own. Service workflow (`ElecServiceRequest` + `ElecServiceVisit`) supports third-party repair shops.
- **RBI Digital Lending Guidelines (2022, 2023, 2025)**: BNPL platforms must operate exclusively with Regulated Entities (REs — banks + NBFCs). EMI partners Bajaj Finserv, HDFC, TVS Credit, IDFC First are all REs — Phase 3 `bajaj-emi-service` / `hdfc-emi-service` integrate directly. No PPI-based BNPL.

### End of master prompt v1.

**Total LOC: ~16,000 across 3 phases. ~38 lib files. ~155 API routes. ~24 dashboard tabs + 1 customer web app. ~46 test cases. ~14-20 weeks of effort.**

**Copy-paste each phase into a fresh MindStack AI coding session. Build strictly in order: Phase 1 → Phase 2 → Phase 3. Each phase is independently shippable but builds on the previous one's models + APIs.**

After all 3 phases, update the `VERTICAL-AUDIT-2026` entry to move **Electronics** from `PARTIAL` (3 models, 8 routes, 0 lib, 1,828-line tab) to `DEEP ERP` (35+ models, 155+ routes, 38 lib files, 24+ tabs + customer web app, ~16,000 LOC).

> **END OF ELECTRONICS-ERP-MASTER-PROMPT-2026 v1.**
