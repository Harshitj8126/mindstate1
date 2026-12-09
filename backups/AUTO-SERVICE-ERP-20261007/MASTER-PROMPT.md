# Auto Service ERP — PRD + Master Prompt v1

## 0. OBJECTIVE
Transform the existing 3-model, 5-route, 1260-LOC-tab Auto Service module into a full **Auto Service ERP** for Indian independent garages + multi-brand service centers. 3 phases, ~8,000 LOC total.

## 1. SCHEMA CHANGES — exact Prisma model definitions

### 1.1 Extend existing models (additive)

**AutoVehicle** — add fields:
- `ownerAddress String?`
- `ownerCity String?`
- `insuranceProvider String?` — ICICI Lombard, Bajaj Allianz, etc.
- `insurancePolicyNo String?`
- `insuranceExpiry DateTime?`
- `pucCertNo String?` — PUC certificate number
- `pucExpiry DateTime?`
- `warrantyExpiry DateTime?` — manufacturer warranty
- `lastServiceDate DateTime?` — denormalized for quick lookup
- `lastServiceOdometer Int?`
- `serviceIntervalDays Int @default(180)` — default 6 months
- `serviceIntervalKm Int @default(10000)` — default 10,000 km
- `chassisNo String?` — VIN/chassis number
- `engineNo String?`
- `color String?`

**AutoJobCard** — add fields:
- `customerApproval Boolean @default(false)` — customer approved the estimate
- `customerApprovedAt DateTime?`
- `estimateAmount Float?` — estimated total before work starts
- `discountAmount Float @default(0)`
- `gstAmount Float @default(0)`
- `grandTotal Float @default(0)` — laborCharge + partsTotal + gstAmount - discountAmount
- `paidAmount Float @default(0)`
- `paymentStatus String @default("unpaid")` — unpaid|partial|paid
- `paymentMode String?` — cash|upi|card
- `invoiceNumber String?` — linked UniversalInvoice
- `universalInvoiceId String?`
- `bayNumber String?` — which service bay
- `deliveredAt DateTime?`
- `customerRating Int?` — 1-5
- `customerFeedback String?`
- `photosJson String?` — JSON array of image URLs (before/after)

### 1.2 New models (8)

```prisma
// ─── Auto Service ERP: Phase 1 models ────────────────────────────────────────

model AutoServicePackage {
  id              String   @id @default(cuid())
  tenantId        String
  name            String   // "Periodic Service (10K km)", "Brake Service", "AC Service"
  category        String   // periodic|brake|ac|electrical|body|wash|custom
  description     String?
  vehicleType     String   @default("four_wheeler") // two_wheeler|four_wheeler|both
  basePrice       Float
  estimatedHours  Float    @default(2) // estimated service time
  includesParts   String?  // JSON: [{partName, qty, unitPrice}]
  includesLabor   String?  // JSON: [{description, laborCost}]
  warrantyDays    Int      @default(0) // service warranty in days
  isActive        Boolean  @default(true)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  bookings        AutoServiceBooking[]
  @@index([tenantId, isActive])
  @@index([category])
}

model AutoServiceBooking {
  id              String   @id @default(cuid())
  tenantId        String
  vehicleId       String
  packageId       String?
  customerName    String
  customerPhone   String
  serviceType     String   // periodic|repair|accident|warranty|custom
  scheduledDate   DateTime
  scheduledSlot   String   // "09:00-11:00", "11:00-13:00", etc.
  status          String   @default("booked") // booked|confirmed|in_bay|in_progress|completed|cancelled|no_show
  bayNumber       String?
  jobCardId       String?  // linked AutoJobCard (created when service starts)
  notes           String?
  reminderSentAt  DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  vehicle         AutoVehicle @relation(fields: [vehicleId], references: [id], onDelete: Cascade)
  package         AutoServicePackage? @relation(fields: [packageId], references: [id], onDelete: SetNull)
  @@index([tenantId, scheduledDate])
  @@index([status])
  @@index([customerPhone])
}

model AutoTechnician {
  id              String   @id @default(cuid())
  tenantId        String
  name            String
  phone           String?
  specialization  String?  // engine|transmission|electrical|body|ac|general
  isActive        Boolean  @default(true)
  currentBay      String?
  rating          Float    @default(0)
  totalJobs       Int      @default(0)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, isActive])
}

model AutoSparePart {
  id              String   @id @default(cuid())
  tenantId        String
  name            String   // "Oil Filter — Maruti Swift"
  partNumber      String?  // OEM/part number
  category        String   @default("general") // oil|filter|brake|electrical|body|tyre|battery|coolant|general
  brand           String?  // Bosch, MRF, Exide, etc.
  vehicleModels   String?  // JSON: ["Maruti Swift", "Maruti Baleno"]
  unitPrice       Float
  costPrice       Float?
  stockQuantity    Int      @default(0)
  reorderLevel     Int      @default(5)
  hsnCode         String?
  gstRate         Float    @default(28)
  isActive        Boolean  @default(true)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, isActive])
  @@index([category])
  @@index([partNumber])
}

model AutoServiceReminder {
  id              String   @id @default(cuid())
  tenantId        String
  vehicleId       String
  reminderType    String   // service_due|insurance_due|puc_due|warranty_due
  dueDate        DateTime
  message         String   // "Your Swift MH12 AB 1234 is due for 20K km service"
  channel         String   @default("whatsapp") // whatsapp|sms|push
  status          String   @default("pending") // pending|sent|failed
  sentAt          DateTime?
  createdAt       DateTime @default(now())
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  vehicle         AutoVehicle @relation(fields: [vehicleId], references: [id], onDelete: Cascade)
  @@index([tenantId, status])
  @@index([dueDate])
}

model AutoServiceEstimate {
  id              String   @id @default(cuid())
  tenantId        String
  vehicleId       String
  estimateNumber  String   // "EST-2026-0001"
  customerName    String
  customerPhone   String
  complaints      String   // JSON: ["engine noise", "brake squeal"]
  diagnosis       String?  // mechanic's findings
  itemsJson       String   // JSON: [{type: "labor"|"part", name, qty, unitPrice, total}]
  laborTotal      Float    @default(0)
  partsTotal      Float    @default(0)
  gstAmount       Float    @default(0)
  grandTotal      Float    @default(0)
  status          String   @default("draft") // draft|sent|approved|rejected|converted
  jobCardId       String?  // linked AutoJobCard after conversion
  validUntil      DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  vehicle         AutoVehicle @relation(fields: [vehicleId], references: [id], onDelete: Cascade)
  @@index([tenantId, status])
  @@index([vehicleId])
}

model AutoBay {
  id              String   @id @default(cuid())
  tenantId        String
  bayNumber       String   // "1", "2", "A", "B"
  bayType         String   @default("general") // general|two_wheeler|four_wheeler|wash|heavy
  isActive        Boolean  @default(true)
  currentJobCardId String?
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, isActive])
}

model AutoLoyaltyCard {
  id              String   @id @default(cuid())
  tenantId        String
  customerPhone   String
  customerName    String?
  pointsBalance   Int      @default(0)
  totalServices   Int      @default(0)
  totalSpent      Float    @default(0)
  freeServicesEarned Int   @default(0)
  freeServicesUsed    Int   @default(0)
  tier            String   @default("bronze") // bronze|silver|gold
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@unique([tenantId, customerPhone])
  @@index([tenantId])
}
```

### 1.3 Reverse relations on Tenant
```prisma
  autoServicePackages    AutoServicePackage[]
  autoServiceBookings    AutoServiceBooking[]
  autoTechnicians        AutoTechnician[]
  autoSpareParts         AutoSparePart[]
  autoServiceReminders   AutoServiceReminder[]
  autoServiceEstimates  AutoServiceEstimate[]
  autoBays               AutoBay[]
  autoLoyaltyCards       AutoLoyaltyCard[]
```

### 1.4 Reverse relations on AutoVehicle
```prisma
  bookings               AutoServiceBooking[]
  reminders              AutoServiceReminder[]
  estimates              AutoServiceEstimate[]
```

## 2. LIB FILE SPECS — Phase 1

### 2.1 `src/lib/auto-erp/service-package-service.ts` (~200 LOC)
- `createServicePackage(tenantId, input)` → creates AutoServicePackage
- `listServicePackages(tenantId, filter)` → paginated list with filter by category, vehicleType, isActive
- `getServicePackage(tenantId, id)` → single package
- `updateServicePackage(tenantId, id, patch)` → update
- `deleteServicePackage(tenantId, id)` → soft delete (isActive=false)
- `getPackagesForVehicle(tenantId, vehicleType)` → packages applicable to vehicle type

### 2.2 `src/lib/auto-erp/booking-service.ts` (~300 LOC)
- `createBooking(tenantId, input)` → creates AutoServiceBooking; checks slot availability; sends WhatsApp confirmation
- `listBookings(tenantId, filter)` → paginated list with filter by date, status, customerPhone
- `getBooking(tenantId, id)` → single booking
- `confirmBooking(tenantId, id)` → status="confirmed"
- `startService(tenantId, id, bayNumber)` → status="in_bay", creates AutoJobCard from booking
- `completeBooking(tenantId, id)` → status="completed"
- `cancelBooking(tenantId, id, reason)` → status="cancelled"
- `markNoShow(tenantId, id)` → status="no_show"
- `getAvailableSlots(tenantId, date)` → returns available time slots (mock: 9-11, 11-1, 2-4, 4-6)
- `sendBookingReminder(tenantId, id)` → WhatsApp reminder to customer

### 2.3 `src/lib/auto-erp/technician-service.ts` (~200 LOC)
- `createTechnician(tenantId, input)` → creates AutoTechnician
- `listTechnicians(tenantId, filter)` → paginated list
- `getTechnician(tenantId, id)` → single technician
- `updateTechnician(tenantId, id, patch)` → update
- `deleteTechnician(tenantId, id)` → isActive=false
- `assignTechnicianToJob(tenantId, jobCardId, technicianId)` → sets AutoJobCard.assignedTech
- `getTechnicianWorkload(tenantId, technicianId)` → returns active jobs count + bay assignment
- `getTechnicianStats(tenantId, dateRange)` → jobs completed, avg rating, avg time

### 2.4 `src/lib/auto-erp/spare-parts-service.ts` (~250 LOC)
- `createPart(tenantId, input)` → creates AutoSparePart
- `listParts(tenantId, filter)` → paginated list with filter by category, brand, vehicleModels
- `getPart(tenantId, id)` → single part
- `updatePart(tenantId, id, patch)` → update
- `deletePart(tenantId, id)` → isActive=false
- `deductPartsFromStock(tenantId, items: [{partId, qty}])` → reduces stockQuantity for each
- `restockPart(tenantId, partId, qty)` → increases stockQuantity
- `getLowStockParts(tenantId)` → parts below reorderLevel
- `searchParts(tenantId, query)` → search by name, partNumber, brand

### 2.5 `src/lib/auto-erp/reminder-service.ts` (~250 LOC)
- `generateReminders(tenantId)` → scans all AutoVehicles; creates AutoServiceReminder rows for vehicles where nextServiceDue is approaching (within 7 days) or insurance/puc/warranty expiring within 30 days
- `listReminders(tenantId, filter)` → paginated list with filter by status, reminderType, dateRange
- `sendReminder(tenantId, reminderId)` → sends WhatsApp/SMS to vehicle owner
- `sendPendingReminders(tenantId)` → batch sends all pending reminders
- `getReminderStats(tenantId)` → total pending, sent, failed + breakdown by type

### 2.6 `src/lib/auto-erp/estimate-service.ts` (~300 LOC)
- `createEstimate(tenantId, input)` → creates AutoServiceEstimate with auto-generated estimateNumber (sequential per FY)
- `listEstimates(tenantId, filter)` → paginated list
- `getEstimate(tenantId, id)` → single estimate
- `updateEstimate(tenantId, id, patch)` → update items, totals
- `approveEstimate(tenantId, id)` → status="approved", sets customerApproval=true
- `rejectEstimate(tenantId, id, reason)` → status="rejected"
- `convertEstimateToJobCard(tenantId, id)` → creates AutoJobCard from estimate items, sets status="converted", links jobCardId
- `getEstimateNumber(tenantId)` → sequential: "EST/2026-27/0001"

### 2.7 `src/lib/auto-erp/bay-service.ts` (~150 LOC)
- `createBay(tenantId, input)` → creates AutoBay
- `listBays(tenantId)` → all bays
- `updateBay(tenantId, id, patch)` → update
- `deleteBay(tenantId, id)` → isActive=false
- `assignJobToBay(tenantId, bayId, jobCardId)` → sets currentJobCardId on bay
- `releaseBay(tenantId, bayId)` → clears currentJobCardId
- `getBayStatus(tenantId)` → returns all bays with their current job status

### 2.8 `src/lib/auto-erp/loyalty-service.ts` (~200 LOC)
- `getOrCreateLoyaltyCard(tenantId, customerPhone, customerName?)` → creates or returns AutoLoyaltyCard
- `earnPoints(tenantId, customerPhone, amount)` → 1 point per ₹100 spent; updates tier
- `redeemFreeService(tenantId, customerPhone)` → deducts 1 from freeServicesEarned, increments freeServicesUsed
- `checkFreeServiceEligibility(tenantId, customerPhone)` → returns {eligible, reason} (eligible after 5 paid services)
- `getLoyaltyStats(tenantId)` → total cards, tier distribution, total points, total free services earned/used

### 2.9 `src/lib/auto-erp/job-card-service.ts` (~400 LOC)
- `createJobCard(tenantId, input)` → creates AutoJobCard with sequential jobCardNumber "JC/2026-27/0001"
- `listJobCards(tenantId, filter)` → paginated list with filter by status, priority, serviceType, vehicleId, assignedTech, dateRange
- `getJobCard(tenantId, id)` → single job card with vehicle + service record
- `updateJobCard(tenantId, id, patch)` → update work done, parts, labor, status
- `addWorkItem(tenantId, jobCardId, item)` → adds a work item to workDone JSON
- `addPartUsed(tenantId, jobCardId, partId, qty)` → adds part to partsUsed JSON + deducts from AutoSparePart stock
- `calculateTotal(tenantId, jobCardId)` → recalculates laborCharge + partsTotal + gstAmount - discountAmount = grandTotal
- `completeJobCard(tenantId, id)` → status="completed", sets completedAt, creates AutoServiceRecord, updates AutoVehicle's lastServiceDate + lastServiceOdometer + nextServiceDue
- `deliverVehicle(tenantId, id, paymentMode)` → status="delivered", sets deliveredAt, creates UniversalInvoice from job card, updates paymentStatus
- `getJobCardStats(tenantId, dateRange)` → total jobs, by status, avg completion time, total revenue

### 2.10 `src/lib/auto-erp/reports-service.ts` (~250 LOC)
- `getDashboardStats(tenantId)` → today's jobs, pending jobs, revenue today, vehicles due for service this week
- `getRevenueReport(tenantId, dateRange)` → revenue from completed/delivered job cards + UniversalInvoices
- `getTechnicianPerformanceReport(tenantId, dateRange)` → per technician: jobs completed, avg rating, avg time, total labor charges
- `getServiceTypeReport(tenantId, dateRange)` → revenue by service type (periodic, repair, accident, etc.)
- `getVehicleHistory(tenantId, vehicleId)` → full service timeline for a vehicle
- `getCustomerReport(tenantId, customerPhone)` → vehicles owned, total services, total spent, loyalty status
- `getDueServicesReport(tenantId)` → vehicles with nextServiceDue in next 30 days
- `getPartsConsumptionReport(tenantId, dateRange)` → parts consumed from job cards, by category

## 3. API ROUTE SPECS

### Service Packages (4)
```
POST   /api/v1/auto/packages                     → createServicePackage
GET    /api/v1/auto/packages                     → list (filter: category, vehicleType, isActive)
GET    /api/v1/auto/packages/[id]                 → getServicePackage
PATCH  /api/v1/auto/packages/[id]                 → updateServicePackage
DELETE /api/v1/auto/packages/[id]                 → deleteServicePackage (soft)
GET    /api/v1/auto/packages/for-vehicle          → getPackagesForVehicle (query: vehicleType)
```

### Bookings (8)
```
POST   /api/v1/auto/bookings                      → createBooking
GET    /api/v1/auto/bookings                      → list (filter: date, status, customerPhone)
GET    /api/v1/auto/bookings/[id]                  → getBooking
POST   /api/v1/auto/bookings/[id]/confirm          → confirmBooking
POST   /api/v1/auto/bookings/[id]/start-service    → startService (creates job card)
POST   /api/v1/auto/bookings/[id]/complete          → completeBooking
POST   /api/v1/auto/bookings/[id]/cancel           → cancelBooking
POST   /api/v1/auto/bookings/[id]/no-show          → markNoShow
GET    /api/v1/auto/bookings/slots                  → getAvailableSlots (query: date)
POST   /api/v1/auto/bookings/[id]/send-reminder     → sendBookingReminder
```

### Technicians (6)
```
POST   /api/v1/auto/technicians                   → createTechnician
GET    /api/v1/auto/technicians                   → list (filter: isActive, specialization)
GET    /api/v1/auto/technicians/[id]               → getTechnician
PATCH  /api/v1/auto/technicians/[id]               → updateTechnician
DELETE /api/v1/auto/technicians/[id]               → deleteTechnician (soft)
POST   /api/v1/auto/technicians/[id]/assign         → assignTechnicianToJob (body: jobCardId)
GET    /api/v1/auto/technicians/[id]/workload      → getTechnicianWorkload
GET    /api/v1/auto/technicians/stats              → getTechnicianStats (query: dateRange)
```

### Spare Parts (7)
```
POST   /api/v1/auto/spare-parts                    → createPart
GET    /api/v1/auto/spare-parts                    → list (filter: category, brand, search)
GET    /api/v1/auto/spare-parts/[id]               → getPart
PATCH  /api/v1/auto/spare-parts/[id]               → updatePart
DELETE /api/v1/auto/spare-parts/[id]               → deletePart (soft)
POST   /api/v1/auto/spare-parts/[id]/restock        → restockPart (body: qty)
GET    /api/v1/auto/spare-parts/low-stock           → getLowStockParts
GET    /api/v1/auto/spare-parts/search              → searchParts (query: q)
```

### Reminders (4)
```
POST   /api/v1/auto/reminders/generate              → generateReminders (cron)
GET    /api/v1/auto/reminders                       → list (filter: status, type, dateRange)
POST   /api/v1/auto/reminders/[id]/send             → sendReminder
POST   /api/v1/auto/reminders/send-pending           → sendPendingReminders (cron)
GET    /api/v1/auto/reminders/stats                  → getReminderStats
```

### Estimates (6)
```
POST   /api/v1/auto/estimates                       → createEstimate
GET    /api/v1/auto/estimates                       → list (filter: status, customerPhone)
GET    /api/v1/auto/estimates/[id]                   → getEstimate
PATCH  /api/v1/auto/estimates/[id]                   → updateEstimate
POST   /api/v1/auto/estimates/[id]/approve           → approveEstimate
POST   /api/v1/auto/estimates/[id]/reject            → rejectEstimate
POST   /api/v1/auto/estimates/[id]/convert           → convertEstimateToJobCard
```

### Bays (5)
```
POST   /api/v1/auto/bays                            → createBay
GET    /api/v1/auto/bays                            → listBays
PATCH  /api/v1/auto/bays/[id]                       → updateBay
DELETE /api/v1/auto/bays/[id]                       → deleteBay (soft)
POST   /api/v1/auto/bays/[id]/assign                → assignJobToBay (body: jobCardId)
POST   /api/v1/auto/bays/[id]/release               → releaseBay
GET    /api/v1/auto/bays/status                      → getBayStatus
```

### Job Cards (extended) (5)
```
POST   /api/v1/auto/jobcards                        → createJobCard (existing route — extend)
GET    /api/v1/auto/jobcards                        → list (existing — extend filter)
POST   /api/v1/auto/jobcards/[id]/add-work            → addWorkItem
POST   /api/v1/auto/jobcards/[id]/add-part            → addPartUsed (deducts stock)
POST   /api/v1/auto/jobcards/[id]/calculate            → calculateTotal
POST   /api/v1/auto/jobcards/[id]/complete             → completeJobCard
POST   /api/v1/auto/jobcards/[id]/deliver              → deliverVehicle (creates invoice)
GET    /api/v1/auto/jobcards/stats                     → getJobCardStats
```

### Loyalty (3)
```
GET    /api/v1/auto/loyalty                          → getOrCreateLoyaltyCard (query: customerPhone)
POST   /api/v1/auto/loyalty/earn                     → earnPoints (body: customerPhone, amount)
POST   /api/v1/auto/loyalty/redeem                   → redeemFreeService (body: customerPhone)
GET    /api/v1/auto/loyalty/check                     → checkFreeServiceEligibility
GET    /api/v1/auto/loyalty/stats                     → getLoyaltyStats
```

### Reports (6)
```
GET    /api/v1/auto/reports/dashboard                 → getDashboardStats
GET    /api/v1/auto/reports/revenue                    → getRevenueReport
GET    /api/v1/auto/reports/technician-performance     → getTechnicianPerformanceReport
GET    /api/v1/auto/reports/service-type               → getServiceTypeReport
GET    /api/v1/auto/reports/vehicle-history/[vehicleId] → getVehicleHistory
GET    /api/v1/auto/reports/due-services               → getDueServicesReport
GET    /api/v1/auto/reports/parts-consumption           → getPartsConsumptionReport
```

**Total Phase 1: ~54 API routes**

## 4. DASHBOARD TAB EXTENSION

Extend `src/components/dashboard/tabs/auto-tab.tsx` with new sub-tabs:
- **Vehicles** (existing — extended with PUC/insurance tracking)
- **Job Cards** (existing — extended with estimate flow + bay assignment + delivery + invoice)
- **Service Packages** (new — CRUD for service packages)
- **Bookings** (new — calendar view + slot selection + status pipeline)
- **Technicians** (new — list + workload + stats)
- **Spare Parts** (new — inventory + low-stock alerts + restock)
- **Estimates** (new — create → send → approve → convert to job card)
- **Reminders** (new — pending/sent + generate + send)
- **Reports** (new — dashboard + revenue + technician + service type + due services)

## 5. TESTING REQUIREMENTS

`tests/auto-service-erp.test.ts` (~500 LOC, ≥15 test cases)
1. Service package CRUD
2. Vehicle booking + slot availability
3. Booking → start service → job card creation
4. Job card + add work item + add part (deduct stock)
5. Job card completion → service record + vehicle update
6. Job card delivery → UniversalInvoice creation
7. Estimate creation → approval → conversion to job card
8. Technician CRUD + assignment + workload
9. Spare parts CRUD + stock deduction + low-stock
10. Reminder generation + sending
11. Bay management (assign/release)
12. Loyalty card earn points + redeem free service
13. Reports: dashboard stats, revenue, technician performance
14. Vehicle history (full service timeline)
15. End-to-end: vehicle registration → booking → estimate → approval → job card → parts → completion → delivery → invoice + loyalty

## 6. ACCEPTANCE CRITERIA

- [ ] 8 new Prisma models + 2 extended models + reverse relations on Tenant
- [ ] 10 lib files under `src/lib/auto-erp/`
- [ ] ~54 API routes under `src/app/api/v1/auto/`
- [ ] auto-tab.tsx extended with 7 new sub-tabs
- [ ] tests/auto-service-erp.test.ts with 15+ test cases
- [ ] Phase 1 + Phase 2 regression check
- [ ] Lint clean + dev server healthy
- [ ] Agent Browser self-verify on Auto Service tab

## 7. ESTIMATED LOC: ~6,000 (Phase 1)
- Schema: ~300
- Lib: ~2,500
- Routes: ~1,800
- Dashboard: ~1,000
- Tests: ~500
