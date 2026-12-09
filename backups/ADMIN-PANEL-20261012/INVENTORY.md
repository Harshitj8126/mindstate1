# MindStack AI — Full Codebase Inventory (2026-10-12)

> **Task ID:** ADMIN-PANEL-INVENTORY-20261012
> **Scope:** exhaustive inventory of the entire MindStack AI platform — every business vertical, every core platform layer, every admin infra, every team/RBAC, every billing component, every integration. Inventory only — **no code changes**. This file is the basis for the Admin Panel PRD.
> **Auditor:** senior code auditor
> **Method:** `Bash` + `Grep` + `Glob` + `Read` + `LS` + one-off `bun -e` query against the live Copilot tool registry.

---

## 0. Platform summary

| Metric | Count | Source |
|---|---|---|
| Total Prisma models | **411** | `grep -c "^model " prisma/schema.prisma` |
| Total `route.ts` files under `/api/v1/` | **1304** | `find src/app/api/v1 -name route.ts \| wc -l` |
| Total `route.ts` lines of code | **63 874** | `find … -exec wc -l` |
| Total dashboard tab components (`src/components/dashboard/tabs/*-tab.tsx`) | **72** | `ls src/components/dashboard/tabs/ \| wc -l` |
| Total `src/lib/*.ts` files | **190** | `ls src/lib/ \| wc -l` |
| Total Copilot tools in DB (CopilotTool rows) | **1 652** | `bun -e "db.copilotTool.count()"` |
| Total AI Employee configs (R1–R7) | **7** | `src/lib/ai-employee/configs.ts` |
| Total business verticals | **11 + `other`** | `src/lib/plans.ts:BUSINESS_TYPES` |
| Total core platform layers | **14** | (this inventory's section 2) |
| Total existing `/api/v1/admin/*` routes | **17** | `find src/app/api/v1/admin -name route.ts` |
| `admin-tab.tsx` LOC | **3 289** | `wc -l src/components/dashboard/tabs/admin-tab.tsx` |
| Industry proactive configs in `industry-proactive.ts` | **11** (restaurant, medical_store, electronics, salon, real_estate, auto_service, travel, retail, agency, coaching, msme) | `src/lib/industry-proactive.ts:979-991` (INDUSTRY_CONFIGS registry) |
| Test files (`tests/*.test.ts`) | **55** | `find tests -name "*.test.ts" \| wc -l` |
| Top-level `/api/v1/<vertical>/` route directories | **71** | `ls src/app/api/v1/ \| wc -l` |
| AI Employee roles in `AI_EMPLOYEE_ROLES` (plans.ts) | **7** | `src/lib/plans.ts:324-459` |
| AI Employee tiered plans | **4** (ai_chatbot / ai_assistant / ai_employee / ai_workforce) | `src/lib/plans.ts:533-689` |
| Base chatbot plans | **5** (student / starter / growth / professional / business) | `src/lib/plans.ts:PLANS` |
| Usage-based add-ons | **4** (extra_broadcasts / ai_content_generation / voice_queries / extra_storage) | `src/lib/plans.ts:725` |

### 0.1 Headline counts per vertical (routes / models / lib files)

| Vertical | `route.ts` | Prisma models (prefix) | `src/lib/<vertical>/` files |
|---|---:|---:|---:|
| electronics | 237 | 45 (Elec*) | 37 |
| msme | 158 | 41 (Msme*) | 36 |
| coaching | 117 | 40 (Coaching* + Coach*) | 37 |
| restaurant | 89 | 20 (Rest*) | 23 |
| kirana (retail) | 76 | 17 (Kirana, Store, Counter, Stock, Cart, Supplier, Purchase, Return, BillScan, KiranaBriefing, CustomerLedger) | 38 (kirana-*.ts) |
| auto | 72 | 13 (AutoVehicle / AutoJobCard / AutoServiceRecord + Auto* Phase 1) | 7 (auto-erp/) |
| crm (real_estate) | 69 | 43 (Crm*) | 7 (real-estate-*.ts) |
| pharmacy (medical_store) | 53 | 21 (Med*) | 19 (pharmacy-erp/) |
| salon | 48 | 30 (Salon*) | 8 (salon-*.ts) |
| asset | 42 | 19 (Asset*) | 7 (asset-*.ts) |
| clinic | 39 | 11 (Clinic*) | 9 (clinic/) |
| travel | 7 | 3 (Travel*) | inline in real-estate/travel files |
| agency | 3 | 1 (AgencyClient) | inline |
| retail (kirana routes also) | 3 (dedicated) | (shared with kirana) | (shared) |
| medical (catch-all) | 8 | (shared with pharmacy/clinic) | (shared) |
| admin (existing) | 17 | (cross-vertical) | 6 (admin-service, usage-service-v2, team-service, add-on-billing-service, retention-service, trial-service) |

### 0.2 Top 10 largest dashboard tabs (by LOC)

| File | LOC |
|---|---:|
| `kirana-tab.tsx` | ~5 800 |
| `admin-tab.tsx` | 3 289 |
| `integrations-tab.tsx` | 2 905 |
| `salon-tab.tsx` | ~2 600 |
| `tickets-tab.tsx` | ~2 400 |
| `broadcasts-tab.tsx` | 2 108 |
| `auto-tab.tsx` | ~2 100 |
| `coaching-tab.tsx` | ~2 050 |
| `electronics-tab.tsx` | ~2 000 |
| `inbox-tab.tsx` | 1 740 |

---

## 1. Business verticals inventory

The verticals are the 11 enumerated `businessType` values in `src/lib/plans.ts:BUSINESS_TYPES` + `other` (catch-all). Each vertical has its own Prisma models, API routes, dashboard tab(s), `src/lib/<vertical>-erp/` (or `src/lib/<vertical>-*.ts`) services, test files, Copilot tools (queried live), AI Employee industries (from `src/lib/ai-employee/configs.ts`), and a per-industry `IndustryProactiveConfig` (from `src/lib/industry-proactive.ts`).

### 1.1 Restaurant (`restaurant`)

- **Prisma models (20, prefix `Rest`):** `RestMenuItem`, `RestReservation`, `RestDailySpecial`, `RestBrand`, `RestBranch`, `RestTable`, `RestInventory`, `RestOrder`, `RestKdsTicket`, `RestWastageLog`, `RestAggregatorReconciliation`, `RestStaffTip`, `RestVendor`, `RestPurchaseOrder`, `RestGoodsReceiptNote`, `RestGuestProfile`, `RestLoyaltyMember`, `RestFeedback`, `RestComplianceLicense`, `RestStaffShift`.
- **API routes (89, `src/app/api/v1/restaurant/`):** 24 subdirs — `aggregator`, `analytics`, `brands`, `compliance`, `dashboard`, `floor-plan`, `inventory`, `inventory-deduction`, `kds`, `loyalty`, `marketing`, `menu`, `multi-brand`, `onboarding`, `orders`, `po`, `pos`, `reservations`, `specials`, `staff`, `tables`, `transfers`, `waitlist`. Notable deep routes:
  - `restaurant/aggregator/webhook/[platform]/route.ts` (Petpooja/Swiggy/Zomato webhooks)
  - `restaurant/aggregator/86/[menuItemId]/route.ts` (86 sold-out items)
  - `restaurant/aggregator/menu-sync/route.ts` + `aggregator/reconcile/route.ts`
  - `restaurant/analytics/{wastage, channel-profitability, menu-engineering, prime-cost, top-selling, staff-performance, peak-hour}`
  - `restaurant/kds/{route, [ticketId]/bump, [ticketId]/recall, expo/[orderId]}`
  - `restaurant/multi-brand/{branch-comparison, branch-rollup, consolidated-pnl, brand-rollup}`
  - `restaurant/loyalty/guests/[id]/{redeem,add-points}` + `loyalty/guests/by-phone`
  - `restaurant/compliance/licenses/[id]/{renew,licenses/expiring}`
  - `restaurant/staff/{payroll/form16, shifts/[id]/{check-in, check-out, no-show}, suggest-staffing, performance}`
  - `restaurant/po/[id]/{send, approve, grn}` (purchase order → GRN)
  - `restaurant/waitlist/[id]/notify`
- **Dashboard tab:** `src/components/dashboard/tabs/restaurant-tab.tsx` (single-tab with internal sub-views — menu, KDS, reservations, inventory, waitlist, analytics, staff, compliance, multi-brand P&L, loyalty).
- **Lib files (`src/lib/restaurant-erp/`, 23):** `aggregator-service.ts`, `analytics-service.ts`, `brand-service.ts`, `compliance-service.ts`, `cuisine-templates.ts`, `direct-order-incentive.ts`, `gst-service.ts`, `inventory-deduction-service.ts`, `inventory-service.ts`, `kds-service.ts`, `loyalty-service.ts`, `marketing-service.ts`, `menu-service.ts`, `multi-brand-service.ts`, `onboarding-service.ts`, `order-service.ts`, `payroll-service.ts`, `po-service.ts`, `pos-service.ts`, `reservation-service.ts`, `staff-service.ts`, `table-service.ts`, `transfer-service.ts`.
- **Test files:** none in `tests/` named `restaurant*` — restaurant coverage is exercised via `phase-c-proactive-ai.test.ts` (industry daily actions) + `copilot-vertical-coverage.test.ts` (Copilot tool registration) + the per-vertical coverage tests.
- **Copilot tools (123, vertical `restaurant`):** queried live — `bun -e "db.copilotTool.groupBy({ by: ['vertical'], _count: true })"` → `restaurant: 123`.
- **AI Employee industries (from `src/lib/ai-employee/configs.ts`):** R1 Receptionist ✓, R2 Salesperson ✓, R3 Customer Service ✓, R4 Inventory Manager ✓, R5 Marketer ✓, R6 Back-Office ✓, R7 Personal Assistant ✓. Restaurant appears in all 7 roles' `industries[]` (lines 51, 91, 121, 165, 190, 223, 267).
- **IndustryProactiveConfig (`RESTAURANT_CONFIG`, lines 106-213):**
  - **dailyActions (3):** `restaurant.daily_special` (broadcast), `restaurant.check_sold_out` (internal), `restaurant.reservation_reminder` (reminder).
  - **weeklyActions (1):** `restaurant.weekly_summary` (insight).
  - **broadcastTemplates (3):** `restaurant.daily_special`, `restaurant.festival`, `restaurant.birthday`.
  - **recommendationPatterns (2):** `restaurant.dow_dish_affinity`, `restaurant.complementary_dish`.
  - Runtime runners: `runRestaurantDailySpecial` (line 1215), `runRestaurantCheckSoldOut` (line 1296), `runRestaurantReservationReminder` (line 1350).

### 1.2 Medical_store (`medical_store`) — pharmacy + clinic + small_hospital

- **Prisma models:**
  - **Pharmacy (21, prefix `Med`):** `MedDrug`, `MedPrescription`, `MedRefill`, `MedBatch`, `MedSupplier`, `MedPurchaseOrder`, `MedPurchaseOrderItem`, `MedGoodsReceivedNote`, `MedGoodsReceivedNoteItem`, `MedPurchaseReturn`, `MedPurchaseReturnItem`, `MedScheduleRegister`, `MedDrugInteraction`, `MedPatientAllergy`, `MedChronicPatient`, `MedLoyaltyCard`, `MedDeliveryOrder`, `MedAbhaLink`, `MedColdChainLog`, `MedNightServiceLog`, `MedInsuranceClaim`.
  - **Clinic (11, prefix `Clinic`):** `ClinicDoctor`, `ClinicSchedule`, `ClinicService`, `ClinicRoom`, `ClinicEquipment`, `ClinicAppointment`, `ClinicWaitlist`, `ClinicReminderLog`, `ClinicNoShowFlag`, `ClinicDoctorLeave`, `ClinicHolidayCalendar`.
  - **Tenant gating:** `Tenant.subType` (null=pharmacy-only, "clinic"=single/multi-doctor, "small_hospital"=OPD+IPD+OT).
- **API routes (pharmacy 53 + clinic 39 + medical 8 = 100):**
  - `src/app/api/v1/pharmacy/` (53 routes): `abha/{scan-qr, link, [abhaNumber]/dispense, [abhaNumber]/records}`, `chronic-patients/send-reminders`, `cold-chain`, `delivery/[id]/{cancel, track, dispatch}`, `drugs`, `expiring`, `gst-report`, `insurance-claims`, `inventory`, `interactions`, `invoices`, `loyalty`, `night-service`, `prescriptions/capture`, `prescriptions/{create,dispense,verify}`, `purchase-orders`, `refills`, `reports`, `schedule-register`, `stock-ledger`, `suppliers`, `users`.
  - `src/app/api/v1/clinic/` (39 routes): `appointments`, `booking/whatsapp-webhook`, `booking/instagram-webhook`, `calendar`, `doctors`, `doctors/{leave, schedule, services}`, `equipment`, `holidays`, `patients`, `reminders/{delivery-status, dispatch}`, `rooms`, `services`, `telemedicine`, `waitlist`.
  - `src/app/api/v1/medical/` (8 routes): top-level pharmacy+clinic dashboard aggregators.
- **Dashboard tab:** `src/components/dashboard/tabs/medical-tab.tsx` (~71 KB) — internal sub-views for pharmacy + clinic (gated on `Tenant.subType`).
- **Lib files:**
  - `src/lib/pharmacy-erp/` (19): `abdm-service.ts`, `billing-service.ts`, `chronic-patient-service.ts`, `cold-chain-service.ts`, `delivery-service.ts`, `expiry-claims-service.ts`, `fhir-service.ts`, `forecast-service.ts`, `insurance-service.ts`, `interaction-service.ts`, `inventory-service.ts`, `loyalty-service.ts`, `night-service-service.ts`, `prescription-service.ts`, `reports-service.ts`, `schedule-register-service.ts`, `substitution-service.ts`, `supplier-service.ts`, `voice-billing-service.ts`.
  - `src/lib/clinic/` (9): `api-helpers.ts`, `booking-service.ts`, `doctor-availability-service.ts`, `multi-channel-coordinator.ts`, `pre-visit-questionnaire-service.ts`, `reminder-service.ts`, `slot-service.ts`, `telemedicine-service.ts`, `waitlist-service.ts`.
- **Test files:** `tests/phase1-pharmacy-erp.test.ts`, `tests/phase2-pharmacy-growth.test.ts` — covers pharmacy Phase 1 + Phase 2.
- **Copilot tools (135, vertical `medical_store`):** queried live → `medical_store: 135`.
- **AI Employee industries:** R1 ✓, R2 ✓, R3 ✓, R4 ✓, R5 ✓, R6 ✓, R7 ✓ — all 7 cover medical_store (lines 51, 91, 121, 165, 190, 223, 267 of `configs.ts`).
- **IndustryProactiveConfig (`MEDICAL_CONFIG`, lines 215-302):**
  - **dailyActions (3):** `medical.refill_due_5d` (reminder), `medical.expiring_drugs` (internal), `medical.chronic_followup` (reminder).
  - **weeklyActions (1):** `medical.weekly_summary` (insight).
  - **broadcastTemplates (2):** `medical.refill`, `medical.flu_season`.
  - **recommendationPatterns (1):** `medical.chronic_refill`.
  - Runtime runners: `runMedicalRefillDue` (line 1402), `runMedicalExpiringDrugs` (line 1461), `runMedicalChronicFollowup` (line 1511).

### 1.3 Retail / Kirana (`retail`)

- **Prisma models (17, mixed prefixes):** `Kirana` (Briefing), `StoreDirectory`, `Counter`, `StockMovement`, `CustomerLedgerEntry`, `Supplier`, `PurchaseRecord`, `ReturnRecord`, `Cart`, `BillScan`, plus shared `InventoryItem`, `PosConnection`, `PosSyncLog`, plus re-used `Customer`, `OrderEvent`, `Contact`, `Broadcast`, `Segment`.
- **API routes (76 + 3):**
  - `src/app/api/v1/kirana/` (76 routes): `accounting/{periods/[id]/close, chart-of-accounts, journal-entries, trial-balance}`, `audit-log/{verify}`, `bank-accounts/{transfer}`, `barcode/{generate, lookup}`, `bill-scans/[id]/{confirm}`, `briefing`, `cash-balance`, `cashbank-transactions`, `checkout/[id]`, `customer-ledger/{settle}`, `customers/[id]`, `dashboard`, `expenses/{summary, categories}`, `forecast`, `goods-received-notes`, `gst-report`, `products/[id]/{adjust-stock, resolve-image}`, `products/stream`, `promotions/[id]`, `purchase-orders/[id]/{send}`, `purchases/[id]`, `quality-inspections`, `stock-movements/{reconcile}`, `store-directory`, `suppliers/[id]`, `upi-link`.
  - `src/app/api/v1/retail/` (3 routes): top-level aggregators.
- **Dashboard tab:** `src/components/dashboard/tabs/kirana-tab.tsx` (~5 800 LOC, the single largest tab in the codebase) + `src/components/dashboard/tabs/retail-tab.tsx` + `src/components/dashboard/tabs/kirana-checkout-view.tsx`.
- **Lib files (38, all `src/lib/kirana-*.ts`):** `kirana-accounting.ts`, `kirana-ai-ordering.ts`, `kirana-ai-tools.ts`, `kirana-audit-log.ts`, `kirana-bank.ts`, `kirana-barcode.ts`, `kirana-bill-vision.ts`, `kirana-bills.ts`, `kirana-briefing.ts`, `kirana-cart.ts`, `kirana-checkout.ts`, `kirana-customer-ledger.ts`, `kirana-demand-forecast.ts`, `kirana-expenses.ts`, `kirana-festivals.ts`, `kirana-geo.ts`, `kirana-gst-report.ts`, `kirana-gst.ts`, `kirana-image-preprocessor.ts`, `kirana-inventory.ts`, `kirana-invoice.ts`, `kirana-offline-queue.ts`, `kirana-ondc.ts`, `kirana-promotions.ts`, `kirana-purchase-orders.ts`, `kirana-purchase-returns.ts`, `kirana-reports.ts`, `kirana-returns.ts`, `kirana-stock-ledger.ts`, `kirana-supplier.ts`, `kirana-upi.ts`, `kirana-voice-input.ts`. Plus `src/lib/gs1-india-client.ts` (EAN lookup) and `src/lib/pos-connectors.ts` (Tally/Vyapar/Petpooja/Marg/Zoho/UrbanPiper).
- **Test files:** none in `tests/` named `kirana*` — covered via `phase-c-proactive-ai.test.ts` (retail.top10_recommendations + retail.birthday_wisher runners).
- **Copilot tools (8, vertical `retail`):** queried live → `retail: 8`.
- **AI Employee industries:** R1 ✓, R2 ✓ (line 91), R3 ✗, R4 ✓ (line 165), R5 ✓ (line 190), R6 ✓ (line 223), R7 ✓ (line 267). R3 Customer Service excludes retail.
- **IndustryProactiveConfig (`RETAIL_CONFIG`, lines 689-765):**
  - **dailyActions (2):** `retail.top10_recommendations` (recommendation), `retail.birthday_wisher` (reminder).
  - **weeklyActions (1):** `retail.weekly_summary` (insight).
  - **broadcastTemplates (2):** `retail.monthly_staples`, `retail.loyalty_tier_upgrade`.
  - **recommendationPatterns (1):** `retail.purchase_gap`.
  - Runtime runners: `runRetailTop10Recommendations` (line 2081), `runRetailBirthdayWisher` (line 2114).

### 1.4 Salon (`salon`)

- **Prisma models (30, prefix `Salon`):** `SalonService`, `SalonServiceProduct`, `SalonStylist`, `SalonAppointment`, `SalonAppointmentService`, `SalonAppointmentNote`, `SalonCustomer`, `SalonProduct`, `SalonStockMovement`, `SalonBlockedSlot`, `SalonWorkSchedule`, `SalonNotificationLog`, `SalonSlotHold`, `SalonMembershipPlan`, `SalonMembership`, `SalonLoyaltyLog`, `SalonGiftVoucher`, `SalonInvoice`, `SalonInvoiceItem`, `SalonPayment`, `SalonAttendance`, `SalonLeave`, `SalonCommissionLog`, `SalonWaitlist`, `SalonWalkInToken`, `SalonPackage`, `SalonPackageItem`, `SalonConsultationForm`, `SalonFeedback`, `SalonCampaign`.
- **API routes (48, `src/app/api/v1/salon/`):** `appointments/[id]`, `attendance`, `availability`, `blocked-slots/[id]`, `calendar`, `cash-reconciliation`, `consultations`, `cron/{maintenance, notify}`, `customers/[id]`, `dashboard`, `deposit-link`, `feedback`, `gst-report`, `invoices/[id]`, `leaves/[id]`, `loyalty`, `memberships/[id]`, `membership-plans`, `notifications`, `packages/[id]`, `products/[id]/{stock-movement}`, `revenue`, `services/[id]`, `slot-holds`, `staff/performance/[stylistId]`, `stylists/[id]`, `vouchers/[code]`, `walk-in-queue/[id]`, `waitlist/[id]`, `work-schedules/[id]`, `ai-chat`.
- **Dashboard tab:** `src/components/dashboard/tabs/salon-tab.tsx` (~2 600 LOC).
- **Lib files (8, `src/lib/salon-*.ts`):** `salon-ai-ordering.ts`, `salon-ai-tools.ts`, `salon-billing.ts`, `salon-membership.ts`, `salon-notifications.ts`, `salon-payroll.ts`, `salon-revenue.ts`, `salon-scheduling.ts`, `salon-waitlist.ts`.
- **Test files:** none in `tests/` named `salon*`.
- **Copilot tools (84, vertical `salon`):** queried live → `salon: 84`.
- **AI Employee industries:** R1 ✓, R2 ✗, R3 ✓, R4 ✓, R5 ✓, R6 ✓, R7 ✓ (R2 Salesperson excludes salon — line 91).
- **IndustryProactiveConfig (`SALON_CONFIG`, lines 381-460):**
  - **dailyActions (2):** `salon.appointment_24h` (reminder), `salon.quarterly_visit` (reminder).
  - **weeklyActions (1):** `salon.weekly_summary` (insight).
  - **broadcastTemplates (2):** `salon.bridal_package`, `salon.festival_offer`.
  - **recommendationPatterns (1):** `salon.complementary_service`.
  - Runtime runners: `runSalonAppointmentReminder` (line 1686), `runSalonQuarterlyVisit` (line 1744).

### 1.5 Real_estate (`real_estate`)

- **Prisma models (43, prefix `Crm`):** `CrmLead`, `CrmProperty`, `CrmPropertyInterest`, `CrmSiteVisit`, `CrmFollowUp`, `CrmProject`, `CrmProjectUnit`, `CrmCostSheet`, `CrmCostSheetItem`, `CrmBooking`, `CrmPaymentPlan`, `CrmPaymentScheduleItem`, `CrmDemandLetter`, `CrmBroker`, `CrmCommissionAccrual`, `CrmActivity`, `CrmCommunicationLog`, `CrmLease`, `CrmRentSchedule`, `CrmConstructionUpdate`, `CrmServiceRequest`, `CrmPipeline`, `CrmStage`, `CrmLeadSource`, `CrmLeadType`, `CrmOrganization`, `CrmAuditLog`, `CrmReraQuarterlyUpdate`, `CrmAiPropertyMatch`, `CrmAiValuation`, `CrmAiNextBestAction`, `CrmSalesMilestone`, `CrmEmailTemplate`, `CrmEmailLog`, `CrmPortalSyncLog`, `CrmHandover`, `CrmPunchListItem`, `CrmSurvey`, `CrmMoveInspection`, `CrmNotice`, `CrmConstructionMilestone`, `CrmLoanApplication`, `CrmKycDocument`.
- **API routes (69, `src/app/api/v1/crm/`):** 31 subdirs — `activities`, `ai`, `audit-log`, `bookings`, `brokers`, `communications`, `construction-milestones`, `construction-updates`, `dashboard`, `email-templates`, `emi`, `follow-ups`, `handovers`, `lead-sources`, `lead-types`, `leads`, `leases`, `loan-applications`, `move-inspections`, `notices`, `organizations`, `pipelines`, `projects`, `properties`, `punch-list`, `reports`, `rera`, `sales-milestones`, `service-requests`, `site-visits`, `surveys`. Plus dedicated dashboard tab sub-files.
- **Dashboard tabs:** `real-estate-dashboard-tab.tsx`, `real-estate-projects-tab.tsx`, `real-estate-bookings-tab.tsx`, `real-estate-visits-tab.tsx`, `real-estate-brokers-tab.tsx`, `real-estate-emi-tab.tsx`, `real-estate-leases-tab.tsx`, `real-estate-rera-tab.tsx`, `real-estate-reports-tab.tsx`, `real-estate-postsales-tab.tsx`, `real-estate-ai-tab.tsx`, `real-estate-shared.tsx` (12 sub-tab files — the most sub-tab files of any vertical).
- **Lib files (7, `src/lib/real-estate-*.ts`):** `real-estate-ai-tools.ts`, `real-estate-ai.ts`, `real-estate-analytics.ts`, `real-estate-audit-log.ts`, `real-estate-crm.ts`, `real-estate-emi.ts`, `real-estate-rera.ts`.
- **Test files:** none in `tests/` named `real-estate*`.
- **Copilot tools (114, vertical `real_estate`):** queried live → `real_estate: 114`.
- **AI Employee industries:** R1 ✓, R2 ✓, R3 ✓, R4 ✓ (line 165), R5 ✓, R6 ✓ (line 223), R7 ✓ — all 7.
- **IndustryProactiveConfig (`REAL_ESTATE_CONFIG`, lines 461-535):**
  - **dailyActions (2):** `real_estate.hot_leads` (followup), `real_estate.site_visit_24h` (reminder).
  - **weeklyActions (1):** `real_estate.weekly_pipeline` (insight).
  - **broadcastTemplates (2):** `real_estate.new_project`, `real_estate.price_drop`.
  - **recommendationPatterns (1):** `real_estate.budget_match`.
  - Runtime runners: `runRealEstateHotLeads` (line 1801), `runRealEstateSiteVisitReminder` (line 1862).

### 1.6 Electronics (`electronics`)

- **Prisma models (45, prefix `Elec`):** `ElecProduct`, `ElecSale`, `ElecServiceRequest`, `ElecSerial`, `ElecWarrantyCard`, `ElecTechnician`, `ElecServiceAssignment`, `ElecServiceVisit`, `ElecInstallBooking`, `ElecExchange`, `ElecAmcContract`, `ElecBranch`, `ElecEmiScheme`, `ElecAiWarrantyCardOcr`, `ElecAiExchangeValuation`, `ElecAiServiceRouting`, `ElecAiProductCompare`, `ElecAiSubstituteRecommend`, `ElecWarrantyLookupLog`, `ElecExtWarrantyNudge`, `ElecAmcRenewalNudge`, `ElecAiVoiceBill`, `ElecFestivalBroadcast`, `ElecReview`, `ElecLoyaltyCard`, `ElecLoyaltyTxn`, `ElecCustomerLtv`, `ElecEmiPartner`, `ElecEmiApplication`, `ElecExtWarrantyPartner`, `ElecExtWarrantySale`, `ElecEwasteLog`, `ElecEwastePickup`, `ElecSmartHomeRegistration`, `ElecInvoiceQr`, `ElecOnlineOrder`, `ElecBrandServiceApiConfig`, `ElecBrandServiceRequest`, `ElecEnergySavingsCalc`, `ElecAssetListing`, `ElecAssetOrder`, `ElecBisCert`, `ElecBulkWaBroadcast`.
- **API routes (237 — the single biggest vertical, `src/app/api/v1/electronics/`):** major subdirs include `warranty-lookup-log`, `emi-partners`, `energy-savings`, `ext-warranty-partners`, `service-requests/[id]/{visits, ai-route, assignments, reassign, assign}`, `sales/[id]/{e-invoice, e-way-bill, create-invoice}`, `whatsapp-catalog/{clear, status, sync}`, `brand-service-requests/{webhook, sync-all, register, [id]/check-status, stats}`, `emi-applications/{webhook, check-preapproved}`, `exchanges/{valuation-accuracy, [id]/{value, valuate-ai, accept, reject, complete, confirm-valuation}}`, `warranty-cards`, `bulk-whatsapp/{segment, send, history}`, `bulk-whatsapp-broadcasts/[id]/{stats, process-responses, execute, cancel}`, `festival-broadcasts/{target-segment, upcoming-festivals, [id]/execute}`, `online-orders/pull-ondc`, `ewaste/{log, pickups}`, `reviews/{average, [id]/push-google}`, `loyalty/{cards, txn}`, `amc/{contracts, renewals}`, `branch`, `bis-cert`, `energy-savings`, `install-bookings`, `smart-home-registrations`, `invoice-qr`.
- **Dashboard tab:** `src/components/dashboard/tabs/electronics-tab.tsx` (~2 000 LOC).
- **Lib files (37, `src/lib/elec-erp/`):** `amc-renewal-nudge-service.ts`, `amc-service.ts`, `asset-listing-service.ts`, `bajaj-emi-service.ts`, `bis-cert-service.ts`, `branch-service.ts`, `brand-service-api-service.ts`, `bulk-wa-broadcast-service.ts`, `customer-crm-service.ts`, `emi-service.ts`, `energy-savings-service.ts`, `ewaste-service.ts`, `exchange-service.ts`, `exchange-valuation-service.ts`, `ext-warranty-nudge-service.ts`, `festival-broadcast-service.ts`, `gowarranty-service.ts`, `gst-billing-service.ts`, `hdfc-emi-service.ts`, `install-service.ts`, `invoice-qr-service.ts`, `loyalty-service.ts`, `online-order-service.ts`, `onsitego-service.ts`, `product-compare-service.ts`, `product-enrichment-service.ts`, `reports-service.ts`, `review-service.ts`, `serial-service.ts`, `service-request-service.ts`, `service-routing-service.ts`, `smart-home-service.ts`, `substitute-recommend-service.ts`, `technician-service.ts`, `voice-bill-service.ts`, `warranty-card-service.ts`, `warranty-ocr-service.ts`.
- **Test files:** `tests/phase1-elec-erp.test.ts`, `tests/phase2-elec-ai.test.ts`, `tests/phase3-elec-premium.test.ts`.
- **Copilot tools (265, vertical `electronics`):** queried live → `electronics: 265` — the largest tool registry of any vertical.
- **AI Employee industries:** R1 ✓, R2 ✓, R3 ✓, R4 ✓, R5 ✓, R6 ✓, R7 ✓ — all 7 (lines 51, 91, 121, 165, 190, 223, 267).
- **IndustryProactiveConfig (`ELECTRONICS_CONFIG`, lines 304-379):**
  - **dailyActions (2):** `electronics.warranty_30d` (followup), `electronics.annual_service` (reminder).
  - **weeklyActions (1):** `electronics.weekly_summary` (insight).
  - **broadcastTemplates (2):** `electronics.warranty_extension`, `electronics.new_arrival`.
  - **recommendationPatterns (1):** `electronics.accessory_pairing`.
  - Runtime runners: `runElectronicsWarrantyExpiring` (line 1565), `runElectronicsAnnualService` (line 1637).

### 1.7 Auto_service (`auto_service`)

- **Prisma models (13, prefix `Auto`):** `AutoVehicle`, `AutoJobCard`, `AutoServiceRecord`, `AutoServicePackage`, `AutoServiceBooking`, `AutoTechnician`, `AutoSparePart`, `AutoServiceReminder`, `AutoServiceEstimate`, `AutoBay`, `AutoLoyaltyCard`.
- **API routes (72, `src/app/api/v1/auto/`):** major subdirs: `ai/{create-booking-nl, create-estimate-nl, due-services, job-status, parse-voice-booking, suggest-diagnosis, suggest-parts, vehicle-history/[vehicleId]}`, `bookings`, `bays`, `job-cards/[id]/{start, complete, labor, parts, status}`, `reminders/{generate, send-pending, [id]/send, stats}`, `service-packages`, `service-records`, `spare-parts`, `technicians`, `vehicles`, `estimates/[id]/{approve, items}`, `loyalty-cards`.
- **Dashboard tab:** `src/components/dashboard/tabs/auto-tab.tsx` (~2 100 LOC).
- **Lib files (7, `src/lib/auto-erp/`):** `auto-ai-tools.ts`, `auto-service.ts`, `bay-optimizer-service.ts`, `customer-portal-service.ts`, `diagnosis-suggest-service.ts`, `service-report-service.ts`, `voice-booking-service.ts`.
- **Test files:** `tests/auto-service-erp.test.ts`, `tests/auto-service-erp-phase2-3.test.ts`.
- **Copilot tools (100, vertical `auto_service`):** queried live → `auto_service: 100`.
- **AI Employee industries:** R1 ✓, R2 ✗ (salesperson excludes auto — line 91), R3 ✓, R4 ✓, R5 ✗ (marketer excludes auto — line 190), R6 ✓, R7 ✓ — 5 of 7.
- **IndustryProactiveConfig (`AUTO_CONFIG`, lines 537-611):**
  - **dailyActions (2):** `auto.service_due_7d` (reminder), `auto.insurance_30d` (reminder).
  - **weeklyActions (1):** `auto.weekly_summary` (insight).
  - **broadcastTemplates (2):** `auto.monsoon_checkup`, `auto.amc_offer`.
  - **recommendationPatterns (1):** `auto.service_history`.
  - Runtime runners: `runAutoServiceDue` (line 1917), `runAutoInsuranceExpiring` (line 1967).

### 1.8 Travel (`travel`)

- **Prisma models (3, prefix `Travel`):** `TravelCustomer`, `TravelItinerary`, `TravelBooking`.
- **API routes (7, `src/app/api/v1/travel/`):** `bookings`, `customers`, `itineraries`, `packages`, `reports`, `dashboard`, plus inline travel-ai-tools.
- **Dashboard tab:** `src/components/dashboard/tabs/travel-tab.tsx` (~67 KB).
- **Lib files (0 dedicated):** travel is implemented inline + via the shared AI tools (`src/lib/salon-ai-tools.ts` pattern does NOT exist for travel — travel uses generic `industry-capture.ts` + `industry-proactive.ts`).
- **Test files:** none in `tests/` named `travel*`.
- **Copilot tools (17, vertical `travel`):** queried live → `travel: 17`.
- **AI Employee industries:** R1 ✗, R2 ✓ (line 91), R3 ✓, R4 ✓ (line 165), R5 ✓, R6 ✓, R7 ✓ — 6 of 7 (R1 Receptionist excludes travel because the receptionist's `tools[]` array doesn't include any travel tool).
- **IndustryProactiveConfig (`TRAVEL_CONFIG`, lines 613-687):**
  - **dailyActions (2):** `travel.document_reminder` (reminder), `travel.passport_expiry` (reminder).
  - **weeklyActions (1):** `travel.weekly_summary` (insight).
  - **broadcastTemplates (2):** `travel.seasonal_package`, `travel.early_bird`.
  - **recommendationPatterns (1):** `travel.repeat_destinations`.
  - Runtime runners: `runTravelDocumentReminder` (line 1981), `runTravelPassportExpiry` (line 2031).

### 1.9 Agency (`agency`)

- **Prisma models (1, prefix `Agency`):** `AgencyClient`.
- **API routes (3, `src/app/api/v1/agency/`):** `clients/[id]`, `clients`, `dashboard`.
- **Dashboard tab:** `src/components/dashboard/tabs/agency-tab.tsx`.
- **Lib files (0 dedicated):** agency re-uses shared infra (broadcast-service, campaign-engine, retention-service, usage-service-v2).
- **Test files:** none in `tests/` named `agency*`.
- **Copilot tools (8, vertical `agency`):** queried live → `agency: 8`.
- **AI Employee industries:** R1 ✓, R2 ✓, R3 ✓, R4 ✗ (line 165), R5 ✓, R6 ✓, R7 ✓ — 6 of 7 (R4 Inventory Manager excludes agency).
- **IndustryProactiveConfig (`AGENCY_CONFIG`, lines 767-834):**
  - **dailyActions (2):** `agency.client_renewal_30d` (followup), `agency.client_health_check` (internal).
  - **weeklyActions (1):** `agency.weekly_client_health_report` (insight).
  - **broadcastTemplates (1):** `agency.feature_announcement`.
  - **recommendationPatterns (1):** `agency.upgrade_path`.
  - Runtime runners: `runAgencyClientRenewal` (line 2153), `runAgencyClientHealthCheck` (line 2210), `runAgencyWeeklyClientHealth` (line 2320).

### 1.10 MSME (`msme`)

- **Prisma models (41, prefix `Msme`):** `MsmeActivityProfile`, `MsmeUdyamProfile`, `MsmeBranch`, `MsmeProductCategory`, `MsmeProduct`, `MsmeProductVariant`, `MsmeProductImage`, `MsmeService`, `MsmePriceList`, `MsmeTdsChallan`, `MsmeTdsReturn`, `MsmeSamadhaanFiling`, `MsmePayrollRun`, `MsmePayslip`, `MsmePfEsiReturn`, `MsmeBom`, `MsmeWorkOrder`, `MsmeShopFloorEntry`, `MsmeJobWorkOrder`, `MsmeJobWorkReturn`, `MsmeAiInvoiceOcr`, `MsmeAiWaCommand`, `MsmeServiceRequest`, `MsmeTimesheet`, `MsmeProject`, `MsmeProjectMilestone`, `MsmeServiceDelivery`, `MsmeCustomerLtv`, `MsmeDunningLetter`, `MsmeAiReminderLog`, `MsmeVendorNegotiationHint`, `MsmeSchemeEligibility`, `MsmeFinancialSnapshot`, `MsmeCashFlowForecast`, `MsmeEcomListing`, `MsmeEcomOrder`, `MsmeEcomOrderItem`, `MsmeEcomReview`, `MsmeUpiAutopaySubscription`, `MsmeUpiAutopayPayment`, `MsmeFestivalDemandForecast`.
- **Tenant gating:** `Tenant.msmeSubType` (manufacturing / trading / services), `Tenant.msmeActivityTypes` (JSON array of secondary activity types).
- **API routes (158, `src/app/api/v1/msme/`):** major subdirs: `activity-profile`, `boms/[id]`, `branches`, `cash-flow/{forecast, late-payers}`, `consumer/orders/[id]/review`, `dashboard-tabs`, `festivals/{forecast/[name], active-alerts, next}`, `images/[id]`, `job-work-orders/[id]/{complete, 57f4-challan, receive}`, `job-work-returns`, `milestones/[id]/complete`, `owner-dashboard`, `payroll/{payslips, runs/[id]/{approve, pay}}`, `products`, `projects`, `purchase-orders`, `samadhaan/{delayed-payments, delayed-receipts, section-43b-alert, [id]/file, form-msme1, form-457}`, `scheme-eligibility`, `service-requests/[id]/{close, hold, cancel, start, assign, resolve, reopen, sla-breached}`, `smart-reminders/{escalate, log}`, `tds/{challans, section-rates, form16a, returns/{prepare, [id]/file}}`, `timesheets`, `udyam/{verify, sync}`, `upi-autopay/{upcoming-charges, subscriptions/[id]/{pause, cancel}}`, `vendor-negotiation/{bulk-suggest, hint/[productId], compare/[productId], cheapest/[productId]}`, `whatsapp-accounting/{execute/[commandId], history, parse}`.
- **Dashboard tab:** `src/components/dashboard/tabs/msme-tab.tsx` (~2 000 LOC).
- **Lib files (36, `src/lib/msme-erp/`):** `activity-profile-service.ts`, `asset-storefront-service.ts`, `bom-service.ts`, `branch-service.ts`, `cash-flow-forecast-service.ts`, `catalog-search-service.ts`, `category-service.ts`, `crm-msme-service.ts`, `customer-ltv-recompute-service.ts`, `ecom-listing-service.ts`, `ecom-order-service.ts`, `ecom-review-service.ts`, `festival-demand-service.ts`, `invoice-ocr-service.ts`, `job-work-service.ts`, `mudra-application-service.ts`, `multi-branch-consolidation-service.ts`, `owner-dashboard-service.ts`, `payroll-service.ts`, `price-list-service.ts`, `product-image-service.ts`, `product-service.ts`, `product-variant-service.ts`, `project-service.ts`, `samadhaan-service.ts`, `scheme-eligibility-service.ts`, `service-catalog-service.ts`, `service-delivery-service.ts`, `service-request-service.ts`, `smart-reminder-service.ts`, `tds-service.ts`, `timesheet-service.ts`, `udyam-service.ts`, `upi-autopay-service.ts`, `vendor-negotiation-service.ts`, `whatsapp-accounting-service.ts`.
- **Test files:** `tests/phase1-msme-erp.test.ts`, `tests/phase2-msme-growth.test.ts`, `tests/phase3-msme-premium.test.ts`.
- **Copilot tools (9, vertical `msme`):** queried live → `msme: 9`.
- **AI Employee industries:** R1 ✓, R2 ✓, R3 ✓, R4 ✓, R5 ✓, R6 ✓, R7 ✓ — all 7 (lines 51, 91, 121, 165, 190, 223, 267).
- **IndustryProactiveConfig (`MSME_CONFIG`, lines 918-976):**
  - **dailyActions (2):** `msme.stock_check` (reorder), `msme.work_order_check` (internal).
  - **weeklyActions (1):** `msme.weekly_production_summary` (insight).
  - **broadcastTemplates (1):** `msme.new_product_announcement`.
  - **recommendationPatterns (1):** `msme.vendor_negotiation`.

### 1.11 Coaching (`coaching`) — 4-phase ERP just completed

- **Prisma models (40):** `CoachingBatch`, `CoachingStudent`, `CoachingFeeRecord`, `CoachingAttendance` (4 Phase-E3) + 36 Phase-1/2/3/4 `Coach*` models: `CoachExam`, `CoachTestSeries`, `CoachDpp`, `CoachMockTest`, `CoachQuestion`, `CoachAttempt`, `CoachReportCard`, `CoachPerformanceAnalytics`, `CoachLeaderboard`, `CoachScholarship`, `CoachFaculty`, `CoachFacultyClassLog`, `CoachPayroll`, `CoachLeaveRequest`, `CoachSubstitution`, `CoachAdmission`, `CoachLead`, `CoachTimetable`, `CoachTimetableSlot`, `CoachBranch`, `CoachBranchUser`, `CoachRoyalty`, `CoachAiPaper`, `CoachAiAnalysis`, `CoachDoubt`, `CoachParentOtp`, `CoachVideo`, `CoachVideoView`, `CoachLiveClass`, `CoachWhiteLabelSetting`, `CoachAiTimetableSubstitution`, `CoachAttendanceAlert` (audit-fix 2026-10-12).
- **API routes (117, `src/app/api/v1/coaching/`):** 34 subdirs — `admissions`, `ai-analysis`, `ai-papers`, `ai-timetable-substitution`, `attempts`, `attendance`, `batches`, `branches`, `dashboard`, `doubts/[id]/{escalate, faculty-reply, ai-answer}`, `dpps`, `exams`, `faculties`, `fees/{razorpay-webhook, [id]/mark-paid, [id]/waive, [id]/extend}`, `leaderboard`, `leads/{funnel, conversion-stats, [id]/convert}`, `leaves/[id]/{approve, reject}`, `live-classes/[id]/{start, end, jitsi-webhook}`, `mock-tests`, `parent-otp`, `parent-portal/{me, broadcasts, doubts, doubt, fees, attendance, results}`, `payroll/{generate, [id]/{approve, pay}}`, `performance`, `questions`, `report-cards`, `roi`, `royalties/{generate, [id]/pay}`, `scholarships`, `students`, `substitutions`, `test-series`, `timetables/slots/[slotId]/clash-check`, `videos`, `white-label/{verify-domain}`.
- **Dashboard tab:** `src/components/dashboard/tabs/coaching-tab.tsx` (~2 050 LOC) with 14 internal sub-tab files: `coach-academic-tab.tsx`, `coach-admission-tab.tsx`, `coach-ai-tab.tsx`, `coach-attendance-tab.tsx`, `coach-branch-tab.tsx`, `coach-faculty-tab.tsx`, `coach-parent-portal-tab.tsx`, `coach-performance-tab.tsx`, `coach-roi-tab.tsx`, `coach-timetable-tab.tsx`, `coach-video-tab.tsx`, `coach-white-label-tab.tsx`.
- **Lib files (37, `src/lib/coaching-erp/`):** `admission-service.ts`, `ai-analysis-service.ts`, `ai-doubt-service.ts`, `ai-employee-coaching-config.ts`, `ai-paper-service.ts`, `ai-timetable-substitution-service.ts`, `attempt-service.ts`, `attendance-service.ts`, `branch-pnl-service.ts`, `branch-service.ts`, `copilot-coaching-tools.ts`, `dpp-service.ts`, `exam-service.ts`, `faculty-service.ts`, `fee-extension-service.ts`, `lead-service.ts`, `leaderboard-service.ts`, `leave-service.ts`, `live-class-service.ts`, `mock-test-service.ts`, `parent-otp-service.ts`, `parent-portal-service.ts`, `payroll-service.ts`, `performance-service.ts`, `question-service.ts`, `rag-retrieval.ts`, `report-card-service.ts`, `roi-service.ts`, `royalty-service.ts`, `scholarship-service.ts`, `substitution-service.ts`, `test-series-service.ts`, `timetable-service.ts`, `video-service.ts`, `video-storage.ts`, `whatsapp-flows.ts`, `white-label-service.ts`.
- **Test files (17):** `tests/coaching-academic.test.ts`, `tests/coaching-admission.test.ts`, `tests/coaching-ai-analysis.test.ts`, `tests/coaching-ai-doubt.test.ts`, `tests/coaching-ai-paper.test.ts`, `tests/coaching-branch.test.ts`, `tests/coaching-exams.test.ts`, `tests/coaching-faculty.test.ts`, `tests/coaching-fee-extensions.test.ts`, `tests/coaching-live-class.test.ts`, `tests/coaching-parent-otp.test.ts`, `tests/coaching-parent-portal.test.ts`, `tests/coaching-performance.test.ts`, `tests/coaching-questions.test.ts`, `tests/coaching-timetable.test.ts`, `tests/coaching-video.test.ts`, `tests/coaching-white-label.test.ts` — 770/770 assertions PASS.
- **Seed scripts:** `prisma/seed-coaching-tools-phase1.ts`, `prisma/seed-coaching-tools-phase2.ts`, `prisma/seed-coaching-tools-phase3.ts`, `prisma/seed-coaching-tools-phase4.ts` (4 phase seeds).
- **Copilot tools (37 total):** `coaching` (lowercase) = 19 + `Coaching` (capitalized) = 18. The two capitalisations are a data inconsistency (Phase 3 seed used "Coaching", others used "coaching"). Slug catalogue: `coaching.admit_student`, `coaching.create_exam_paper`, `coaching.grade_attempt`, `coaching.generate_report_card`, `coaching.publish_leaderboard`, `coaching.mark_attendance`, `coaching.create_timetable`, `coaching.run_payroll`, `coaching.send_fee_reminder`, `coaching.request_substitute`, `coaching.ai_generate_paper`, `coaching.ai_analyze_performance`, `coaching.ai_answer_doubt`, `coaching.recommend_dpp`, `coaching.send_otp_whatsapp`, `coaching.verify_otp_whatsapp`, `coaching.book_doubt_session`, `coaching.substitute_faculty`.
- **AI Employee industries:** R1 ✓ (added in Phase 2), R2 ✓ (Phase 2), R3 ✓ (Phase 1+3+4), R4 ✓ (Phase 1), R5 ✓ (Phase 1), R6 ✓ (Phase 1+2+3), R7 ✓ (all phases) — all 7 (lines 51, 91, 121, 165, 190, 223, 267).
- **IndustryProactiveConfig (`COACHING_CONFIG`, lines 838-916):**
  - **dailyActions (3):** `coaching.fee_reminder` (reminder), `coaching.attendance_alert` (internal), `coaching.publish_attempt_results` (internal).
  - **weeklyActions (2):** `coaching.weekly_batch_summary` (insight), `coaching.weekly_parent_narrative` (communication).
  - **broadcastTemplates (1):** `coaching.batch_announcement`.
  - **recommendationPatterns (1):** `coaching.fee_followup`.

### 1.12 Other (`other` — catch-all)

- **Prisma models:** none directly — uses `Tenant.customSector` (free-text) so the AI's system prompt + industry-proactive defaults to `retail` (see `getIndustryProactiveConfig` fallback at line 994).
- **API routes:** no dedicated routes — re-uses core platform + retail routes.
- **Dashboard tab:** all common tabs render — no `other-tab.tsx`. The signup form lets the user type a custom sector label which is stored in `Tenant.customSector` and injected into the chatbot's system prompt.
- **Lib files:** `src/lib/industry-capture.ts` (generic industry capture), `src/lib/industry-prompts.ts` (generic prompts).
- **Copilot tools (752, vertical `null`):** cross-vertical tools with no `vertical` set — the catch-all. These are the platform-wide tools (customer.list, customer.create, customer.update, broadcast.create, broadcast.send, ticket.create, ticket.assign, ticket.close, invoice.list, invoice.create, report.generate, finish, ask_user, etc.).
- **AI Employee industries:** none of R1–R7 explicitly list `other` — but R7 Personal Assistant has `tools: []` (no restriction) so it covers `other` implicitly.
- **IndustryProactiveConfig:** none — `getIndustryProactiveConfig("other")` falls back to `RETAIL_CONFIG` (line 994).

---

## 2. Core platform layers inventory (14 layers)

### 2.1 AI Chatbot (RAG, multi-channel, multi-lingual)

- **Prisma models (4):** `Chatbot`, `KnowledgeDocument`, `KnowledgeFolder`, `DocumentChunk`, `VectorIndex`, `KnowledgeQA`, `SelfLearningProposal`, `Conversation`, `Message`, `UserMemory`, `ConversationSummary`, `SearchLog`.
- **API routes:** `/api/v1/chatbots/{route, [id]}`, `/api/v1/query/{route, agent, stream, voice, tts, multimodal, health}`, `/api/v1/rag/health`, `/api/v1/documents/{route, [id], reindex}`, `/api/v1/kb/{knowledge, qa, stats, self-learning/{proposals, run, [id]/approve, [id]/reject}}`.
- **Dashboard tabs:** `chatbot-config-tab.tsx`, `embed-share-tab.tsx`, `knowledge-base-tab.tsx` (1 242 LOC, 4 internal sub-tabs: `qa`, `documents`, `self-learning`, `all`).
- **Lib files:** `src/lib/ai.ts`, `src/lib/ai-agent.ts`, `src/lib/ai-agent-loop.ts`, `src/lib/ai-agent-router.ts`, `src/lib/ai-agent-service.ts`, `src/lib/ai-copilot-service.ts`, `src/lib/ai-multimodal-tools.ts`, `src/lib/ai-vlm-service.ts`, `src/lib/embeddings.ts`, `src/lib/reranker.ts`, `src/lib/retrieval.ts`, `src/lib/rich-response.ts`, `src/lib/semantic-cache.ts`, `src/lib/text-processing.ts`, `src/lib/vector-store.ts`, `src/lib/web-search.ts`, `src/lib/kb-service.ts`, `src/lib/query-classifier.ts`, `src/lib/streaming-helpers.ts`, `src/lib/response-formatter.ts`, `src/lib/asr-service.ts`, `src/lib/tts-service.ts`.
- **Copilot tools:** 752 cross-vertical (`vertical=null`).
- **AI Employee roles:** R1 Receptionist (chatbot is R1's primary surface).
- **WhatsApp templates:** `order_confirmation`, `payment_received`, `delivery_update`, `low_stock_alert`, `weekly_offer` (in `src/lib/whatsapp-templates.ts`).
- **Languages supported:** 14 (en, hi, bn, te, mr, ta, gu, ur, kn, or, pa, ml, as, bho) — see `User.preferredLocale` + `Chatbot.language`.

### 2.2 AI Copilot (Plan → Act → Verify loop)

- **Prisma models (10):** `CopilotTool`, `CopilotCapabilityEdge`, `TenantToolOverride`, `CopilotTenantSkillMemory`, `CopilotAgentTurn`, `CopilotPendingApproval`, `CopilotTenantBudget`, `CopilotLearningPair`, `AICopilotSession`, `AICopilotMessage`, `OwnerDirective`, `AIPersonaOverride`.
- **API routes (9 + 4):** `/api/v1/ai-copilot/{route, directives, feedback, multimodal, persona, sessions, suggestions, sessions/[id]}`, `/api/v1/copilot/{approvals, metrics, ...}` (4 routes).
- **Dashboard tab:** `src/components/dashboard/tabs/ai-copilot-tab.tsx` (1 073 LOC).
- **Lib files (`src/lib/copilot/`, 11):** `agent-loop.ts`, `context-builder.ts`, `copilot-realtime-client.ts`, `llm-judge.ts`, `loop-guard.ts`, `planner.ts`, `reflector.ts`, `self-learning.ts`, `tool-catalogue.ts`, `tool-executor.ts`, `tool-handlers.ts`. Plus `src/lib/ai-copilot-service.ts` (top-level), `src/lib/tool-registry.ts` (the global tool registry), `src/lib/api-key-service.ts`.
- **Copilot tools:** 1 652 rows in `CopilotTool` table (queried live).
- **AI Employee roles:** R7 Personal Assistant uses ALL Copilot tools (empty `tools[]` array = no restriction — line 273 of configs.ts).
- **Self-audit hooks:** the loop emits a `CopilotAgentTurn` per tool call (unbypassable), creates `CopilotPendingApproval` for destructive tools, writes `CopilotLearningPair` on thumbs-down, updates `TenantToolOverride` + `CopilotTenantSkillMemory` on approval.
- **Per-tenant budget:** `CopilotTenantBudget` (monthly token cap default 500 000, fail-closed CSV `failClosedVerticals`).
- **RBAC:** `CopilotTool.rbacRoles` (CSV of allowed roles — null = everyone).
- **Test files:** `tests/copilot-agent-loop.test.ts`, `tests/copilot-asset-promotion.test.ts`, `tests/copilot-context.test.ts`, `tests/copilot-foundation.test.ts`, `tests/copilot-frontend-bridge.test.ts`, `tests/copilot-loop-guard.test.ts`, `tests/copilot-rbac-budget.test.ts`, `tests/copilot-self-learning.test.ts`, `tests/copilot-vertical-coverage.test.ts` (9 tests).

### 2.3 AI Employees (R1-R7)

- **Prisma models (3):** `AiEmployeeRoleConfig`, `AiActionProposal`, `AiActionLog`, `AgentAction`, `InsightReport`, `OwnerCommand`, `DailyChecklistItem`, `StaffSchedule`, `RevenueTarget`, `ScheduledJob`.
- **API routes (4):** `/api/v1/ai-employee/proactive/{route, [id], [id]/approve, [id]/reject}`, `/api/v1/ops/{ai-employee/tick, ai-employee/roi, ai-employee, ai-employee/approvals, approvals, staff, revenue, commands, checklist, checklist/[id]}` (10 routes under `/ops`).
- **Dashboard tab:** `src/components/dashboard/tabs/ai-employee-tab.tsx` (408 LOC) — roles grid + activity feed + ROI summary + audit trail.
- **Lib files (6, `src/lib/ai-employee/`):** `configs.ts` (R1-R7 declarative configs), `employee-loop.ts` (the shared Copilot-loop wrapper), `learning-loop.ts`, `supervisor.ts`, `triggers.ts` (4 trigger types — schedule/event/threshold/anomaly), `vertical-dispatchers.ts`. Plus `src/lib/ai-employee-agent-loop.ts`, `src/lib/ai-employee-asset-detectors.ts`, `src/lib/ai-employee-asset-handlers.ts`, `src/lib/ai-employee-event-bus.ts`, `src/lib/ai-employee-predictive.ts`, `src/lib/ai-employee-proactive-service.ts`, `src/lib/ai-employee-responsive.ts`, `src/lib/ai-employee-roles.ts`, `src/lib/ai-employee-scheduler.ts`, `src/lib/ai-employee-shared-context.ts` (10 ai-employee-*.ts files at top level).
- **R1-R7 configs (`src/lib/ai-employee/configs.ts`, 360 LOC):**
  - **R1 Receptionist** (₹999/mo, 11 industries — all except `other`): tools = `salon.list_services, salon.check_availability, salon.book_appointment, salon.cancel_appointment, salon.add_to_waitlist, customer.list, customer.create, customer.update, broadcast.create, coaching.admit_student, coaching.send_otp_whatsapp, coaching.verify_otp_whatsapp`. defaultAutonomy: `notify`. Triggers: schedule `*/5 9-21 * * *` + event `booking.cancelled`. Config: `{scanWindowHours: 48, noShowThreshold: 0.6, maxWaitlistFill: 3}`.
  - **R2 Salesperson** (₹999/mo, 10 industries — all except auto_service + salon): tools = `customer.list, customer.update, broadcast.create, campaign.create, campaign.enroll, coaching.send_fee_reminder`. defaultAutonomy: `approve`. Triggers: schedule `0 * * * *` + threshold `customer.churnRisk > 0.7`.
  - **R3 Customer Service** (₹999/mo, 10 industries): tools = `ticket.create, ticket.assign, ticket.close, invoice.list, report.generate, customer.list, coaching.mark_attendance, coaching.recommend_dpp, coaching.ai_analyze_performance, coaching.book_doubt_session`. defaultAutonomy: `notify`. Triggers: schedule `0 18 * * *` + anomaly `revenue_drop` (7-day window) + event `complaint.logged`.
  - **R4 Inventory Manager** (₹999/mo, 11 industries): tools = `msme.list_products, msme.create_work_order, report.generate, customer.list`. defaultAutonomy: `notify`. Triggers: schedule `0 10 * * *` + threshold `stock.level < 5`.
  - **R5 Marketer** (₹1499/mo, 10 industries): tools = `broadcast.create, broadcast.send, campaign.create, campaign.enroll, campaign.pause, asset-promotion.create, asset-promotion.list_audiences, customer.list, coaching.publish_leaderboard`. defaultAutonomy: `approve`. Triggers: schedule `0 9 * * *` + event `festival.upcoming`.
  - **R6 Back-Office Assistant** (₹1499/mo, 11 industries): tools = `report.generate, ticket.create, ticket.close, invoice.list, invoice.create, coaching.create_exam_paper, coaching.grade_attempt, coaching.generate_report_card, coaching.create_timetable, coaching.run_payroll, coaching.admit_student, coaching.ai_generate_paper`. defaultAutonomy: `notify`. Triggers: schedule `*/15 9-21 * * *` + event `complaint.logged`.
  - **R7 Personal Assistant** (₹1999/mo, 11 industries): `tools: []` (empty = ALL 1 652 Copilot tools — no restriction). defaultAutonomy: `approve`. Triggers: schedule `0 9 * * *`. Includes every coaching.* slug with explicit autonomy for the planner.
- **WhatsApp templates:** re-uses the 5 chatbot templates + `coaching_fee_reminder`, `coaching_attendance_alert`, `coaching_result_published`, `coaching_otp_login`, `coaching_performance_insight` (5 coaching templates).
- **Test files (9):** `tests/ai-employee-cross-vertical.test.ts`, `tests/ai-employee-learning.test.ts`, `tests/ai-employee-predictive.test.ts`, `tests/ai-employee-responsive.test.ts`, `tests/ai-employee-roi.test.ts`, `tests/ai-employee-structural.test.ts`, `tests/ai-employee-ticks.test.ts`, `tests/ai-employee-triggers.test.ts`, `tests/ai-employee-unified-loop.test.ts`.

### 2.4 ASSET (consumer-facing storefront + paid promotions)

- **Prisma models (19, prefix `Asset`):** `AssetStorefront`, `AssetListing`, `AssetInquiry`, `AssetConsumer`, `AssetConsumerPushSubscription`, `AssetConsumerFollow`, `AssetConsumerNotificationPreference`, `AssetPromotion`, `AssetPromotionSend`, `AssetPromotionClick`, `AssetPromotionWallet`, `AssetPromotionWalletTxn`, `AssetPromotionPurchase`, `AssetPromotionReport`, `AssetPromotionVariant`, `AssetLookalikeAudience`, `AssetConsumerAiSession`, `AssetConsumerAiMessage`, `AssetConsumerAiToolCall`.
- **API routes (42, `src/app/api/v1/asset/`):**
  - **consumer (12 routes):** `signup`, `me`, `profile`, `follow`, `unfollow`, `alerts-toggle`, `promo-opt-in`, `push-subscribe`, `push-unsubscribe`, `push/test-push`, `ai/{chat, feedback, health, multimodal, recent-session, sessions, suggestions}`.
  - **listings (4 routes):** `route`, `[id]`, `[id]/publish`, `publish-all`, `upload-image`.
  - **promotion (15 routes):** `route`, `[id]`, `[id]/{send, cancel, analytics, report, ab-test-winner}`, `audience-estimate`, `audiences`, `click-track`, `cross-channel`, `lookalike`, `templates`, `wallet`, `wallet/topup`, `wallet/topup/verify`.
  - **storefront, inquiries, import-sources** (4 routes).
- **Dashboard tab:** `src/components/dashboard/tabs/asset-tab.tsx` (1 803 LOC, 4 internal sub-tabs: `storefront`, `listings`, `inquiries`, `promote`) + `src/components/dashboard/tabs/asset-promote-view.tsx` (635 LOC).
- **Lib files (7):** `src/lib/asset-consumer-ai.ts`, `src/lib/asset-consumer-ai-auth.ts`, `src/lib/asset-consumer-ai-tools.ts`, `src/lib/asset-consumer-auth.ts`, `src/lib/asset-promotion-service.ts`, `src/lib/asset-promotion-moderation.ts`, `src/lib/asset-promotion-pricing.ts`, `src/lib/asset-promotion-templates.ts`, `src/lib/asset-promotion-wallet.ts`, `src/lib/asset-promotion-wallet-webhook.ts`, `src/lib/asset-promotion-banned-keywords.json`.
- **Tenant trusted-lane:** `Tenant.assetPromoTrusted` (5 approved promos with no complaints → trusted, skip human review) + `Tenant.assetPromoSuspended` (10+ reports in 7 days → suspended).
- **Admin route:** `/api/v1/admin/asset-promotion/{review-queue, [id]/approve, [id]/reject}` (3 admin routes).

### 2.5 Knowledge Base (document upload, chunking, embeddings)

- **Prisma models:** `KnowledgeDocument`, `KnowledgeFolder`, `DocumentChunk`, `VectorIndex`, `KnowledgeQA`, `SelfLearningProposal`.
- **API routes:** `/api/v1/documents/{route, [id], reindex}`, `/api/v1/kb/{knowledge, qa, qa/[id], stats, self-learning/{proposals, proposals/[id]/approve, proposals/[id]/reject, run}}`, `/api/v1/folders/route`, `/api/v1/labels/route`.
- **Dashboard tab:** `src/components/dashboard/tabs/knowledge-base-tab.tsx` (1 242 LOC, 4 sub-tabs: `qa`, `documents`, `self-learning`, `all`).
- **Lib files:** `src/lib/kb-service.ts`, `src/lib/embeddings.ts`, `src/lib/retrieval.ts`, `src/lib/reranker.ts`, `src/lib/semantic-cache.ts`, `src/lib/text-processing.ts`, `src/lib/vector-store.ts`, `src/lib/document-extraction.ts`, `src/lib/ocr-service.ts`, `src/lib/industry-capture.ts`.
- **Test files:** `tests/copilot-context.test.ts`, `tests/copilot-self-learning.test.ts`.

### 2.6 Conversations / Inbox

- **Prisma models (9):** `Conversation`, `Message`, `ConnectedChannel`, `ChannelEvent`, `ChannelHealth`, `PrivateNote`, `ConversationLabel`, `ConversationLabelLink`, `ConversationRead`, `Contact`, `ContactLabel`, `ContactLabelLink`, `UserMemory`, `ConversationSummary`.
- **API routes (20 + 18):** `/api/v1/inbox/{contacts, conversations, labels, stream}`, `/api/v1/conversations/{route, [id]}`, `/api/v1/channels/{route, [id], [id]/{health, restart, confirm, qr, qr-status, sync}, events, instagram/{auth, callback, webhook}, whatsapp/connect, whatsapp-business/{connect, webhook, upgrade, [id]/{templates, send-template}}}` (18 routes).
- **Dashboard tab:** `src/components/dashboard/tabs/inbox-tab.tsx` (1 740 LOC) + `src/components/dashboard/tabs/conversations-tab.tsx` (346 LOC) + `src/components/dashboard/tabs/channels-tab.tsx` (1 900 LOC).
- **Lib files:** `src/lib/inbox-service.ts`, `src/lib/inbox-event-bus.ts`, `src/lib/channel-service.ts`, `src/lib/whatsapp-channel-adapter.ts`, `src/lib/instagram-service.ts`, `src/lib/whatsapp-service.ts`, `src/lib/whatsapp-business-service.ts`, `src/lib/whatsapp-multimodal.ts`, `src/lib/whatsapp-media.ts`, `src/lib/whatsapp-commerce.ts`, `src/lib/whatsapp-flows.ts`, `src/lib/event-emitter.ts`, `src/lib/event-bus-redis.ts`, `src/lib/round-robin.ts`.
- **Real-time:** SSE EventSource at `/api/v1/inbox/stream` (genuine push, not polling).
- **Scope enforcement:** `User.scope.allowedChannelIds` + `allowedLabelIds` — enforced server-side at every list/detail query.

### 2.7 Team Collaboration

- **Prisma models (3):** `User`, `Session`, `TeamInvite`, `PrivateNote`, `ConversationRead`, `ConversationLabelLink`.
- **API routes (6 + 6):** `/api/v1/team/{route, [id], invites, invites/[id], invites/accept, invite/[token]}` (6 routes), plus 6 admin-team routes (covered in section 3).
- **Dashboard tab:** `src/components/dashboard/tabs/team-tab.tsx` (706 LOC) — list + invite + edit-scope + deactivate/reactivate.
- **Lib files:** `src/lib/team-service.ts` (536 LOC) — `inviteTeammate`, `acceptInvite`, `listTeammates`, `updateTeammate`, `removeTeammate`, `setAvailability`, `invalidateUserSessions`, `getTeammateScope`, `listPendingInvites`, `revokeInvite`, `validateInvite`. Plus `src/lib/round-robin.ts` (Phase 3 round-robin assignment respecting `User.availability`).
- **Scope JSON shape (UserScope):** `{allowedChannelIds: string[]|null, allowedLabelIds: string[]|null, maskPhoneNumbers: boolean, canSendReplies: boolean (default true), canManageTeam: boolean (default false), canUseBulkActions: boolean (default true)}` — defined in `src/lib/api-helpers.ts:41-47` + mirrored in `src/lib/api-client.ts:236-241` and `src/lib/team-service.ts:22-27`.

### 2.8 Billing / Subscription (5 plan tiers + 4 AI add-on tiers + Razorpay)

- **Prisma models (8):** `Subscription`, `Invoice`, `TenantPaymentConfig`, `AddOnPurchase`, `UsageAllowanceOverride`, `CustomerDataRequest`, `UniversalInvoice`, `UniversalInvoiceItem`, `UniversalInvoiceTax`, `UniversalPayment`.
- **API routes (10 + 8 razorpay + 10 admin):**
  - `/api/v1/billing/{razorpay/{verify, webhook, oauth/{start, callback, status, disconnect}, create, keys}, subscription, usage}` (10 routes).
  - `/api/v1/admin/{billing/add-on, billing/add-on/purchase, billing/add-on/verify, subscription}` (10 admin billing routes — covered in section 5).
  - `/api/v1/coaching/fees/razorpay-webhook/route.ts` (coaching fees webhook — vertical-specific).
- **Dashboard tab:** `src/components/dashboard/tabs/billing-settings-tab.tsx` (consolidated — 3 sub-tabs: `billing`, `payments`, `settings`) → renders `BillingTab.tsx` (702 LOC) + `PaymentGatewaySettings.tsx` + `SettingsTab.tsx`.
- **Lib files:** `src/lib/plans.ts` (787 LOC, single source of truth for plans/tiers/addons), `src/lib/usage-service-v2.ts` (767 LOC), `src/lib/add-on-billing-service.ts` (539 LOC), `src/lib/trial-service.ts` (103 LOC), `src/lib/usage-tracker.ts` (Phase 8 counters), `src/lib/razorpay-service.ts` (877 LOC), `src/lib/razorpay-oauth.ts` (189 LOC).
- **5 base plans (PLANS, lines 38-218):**
  - `student` — ₹0/mo, 100 queries, 1 chatbot, 10 doc pages, 100 ASSET promo sends.
  - `starter` — ₹499/mo (₹4 999/yr), 500 queries, 1 chatbot, 20 doc pages.
  - `growth` — ₹999/mo (₹9 999/yr), 3 000 queries, 1 chatbot, 50 doc pages, WhatsApp ✓, popular.
  - `professional` — ₹1 999/mo (₹19 999/yr), 10 000 queries, 3 chatbots, 1 POS connection, priority support.
  - `business` — ₹4 999/mo (₹49 999/yr), 50 000+ queries, unlimited chatbots, 3 POS connections, white-label ✓, API access ✓, SLA.
- **4 AI Employee tiers (AI_EMPLOYEE_TIERS, lines 533-689):**
  - `ai_chatbot` — ₹999/mo (₹9 999/yr), 1 000 queries, 1 chatbot, 1 channel, R1 only, 1 seat, 1 500 AI calls, 200 ASSET sends.
  - `ai_assistant` — ₹1 999/mo (₹19 999/yr), 5 000 queries, 2 chatbots, 2 channels, R1+R3+R6, 3 seats, 7 500 AI calls, 1 000 ASSET sends, popular.
  - `ai_employee` — ₹3 999/mo (₹39 999/yr), 20 000 queries, 5 chatbots, 3 channels, all 7 roles, 5 seats, 30 000 AI calls, 5 000 ASSET sends.
  - `ai_workforce` — ₹7 999/mo (₹79 999/yr), unlimited queries, unlimited chatbots, 5 channels, all 7 roles, 20 seats, unlimited AI calls, 10 000 ASSET sends, white-label + API + dedicated support.
- **4 usage add-ons (USAGE_ADDONS, lines 725-758):** `extra_broadcasts` (₹0.5/msg), `ai_content_generation` (₹2/gen), `voice_queries` (₹1/query — future), `extra_storage` (₹100/GB-mo).
- **3 bundles (BUNDLES, lines 88-130):** `starter-bundle` (₹699/mo, Growth AI Chatbot + Basic Sync), `growth-bundle` (₹1 499/mo, Professional + Standard Sync, popular), `power-bundle` (₹3 499/mo, Business + Pro Sync).
- **Add-on pricing (ADDON_PRICES, usage-service-v2.ts:615):** `team_seats` ₹499/seat-mo, `ai_usage` ₹199/1000 calls, `broadcasts` ₹99/100 msgs, `connected_channels` ₹299/channel-mo.
- **Razorpay env vars:** `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_OAUTH_CLIENT_ID`, `RAZORPAY_OAUTH_SECRET`, `RAZORPAY_OAUTH_REDIRECT_URI`. DEV MODE = no env vars set.

### 2.9 Notifications (Firebase FCM + email + in-app)

- **Prisma models (4):** `PushSubscription`, `NotificationLog`, `NotificationPreference`, `FlowSession` (WhatsApp Flow sessions).
- **API routes:** `/api/v1/push/{vapid-public-key, send, subscribe}`, `/api/v1/notifications`, `/api/v1/notification-preferences`, `/api/v1/salon/notifications` (vertical-specific).
- **Dashboard tab:** `src/components/dashboard/notification-center.tsx` (236 LOC — bell-icon dropdown).
- **Lib files:** `src/lib/push-service.ts` (246 LOC), `src/lib/firebase-admin.ts` (213 LOC), `src/lib/firebase-auth-service.ts` (392 LOC), `src/lib/firebase-client.ts` (247 LOC), `src/lib/consumer-push-service.ts` (ASSET consumer push), `src/lib/salon-notifications.ts`.
- **push-service.ts exports (10):** `isPushEnabled`, `getVapidPublicKey`, `subscribeToPush`, `sendPushNotification`, `logNotification`, `getRecentNotifications`, `markAllNotificationsRead`, `getUnreadNotificationCount`, plus `PushNotificationInput` + `PushNotificationResult` types.
- **Env vars:** `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `FCM_VAPID_PRIVATE_KEY`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID`.
- **Notification types** (`NotificationLog.type`): `order_placed`, `payment_received`, `low_stock`, `image_resolved`, `info`. NotificationPreference has `push/whatsapp/inApp` toggles per type.

### 2.10 Automation (proactive AI triggers, campaigns, broadcasts)

- **Prisma models (15):** `AutomationRule`, `AutomationRuleExecution`, `ReminderRule`, `ReminderDispatch`, `Segment`, `SegmentMembership`, `Broadcast`, `BroadcastRecipient`, `BroadcastTemplate`, `RecipientList`, `OptOutRecord`, `CampaignSequence`, `CampaignEnrollment`, `ContentDraft`, `ScheduledJob`, `OwnerCommand`, `InsightReport`, `DailyChecklistItem`, `StaffSchedule`, `RevenueTarget`, `AiActionProposal`, `AiActionLog`.
- **API routes:** `/api/v1/automation/{rules, rules/[id], rules/[id]/toggle, rules/[id]/log, log, assistant}` (6 routes), `/api/v1/campaigns/{route, [id], [id]/enroll, [id]/cancel, process}` (5 routes), `/api/v1/broadcasts/{route, [id], templates, recipient-lists, v2, v2/[id], v2/[id]/{retry-failed, duplicate, stop}}` (9 routes), `/api/v1/segments/{route, [id], engine}` (3 routes), `/api/v1/reminders/{route, [id]}` (2 routes), `/api/v1/proactive/{industry, run}` (2 routes), `/api/v1/opt-outs` (1), `/api/v1/safe-send/{health, health/[channelId], check}` (3).
- **Dashboard tab:** `src/components/dashboard/tabs/automation-tab.tsx` (1 923 LOC, 2 sub-tabs: `rules`, `log`) + `src/components/dashboard/tabs/broadcasts-tab.tsx` (2 108 LOC) + `src/components/dashboard/tabs/campaigns-tab.tsx` (1 048 LOC).
- **Lib files:** `src/lib/automation-engine.ts`, `src/lib/rule-assistant-service.ts`, `src/lib/broadcast-service.ts`, `src/lib/broadcast-service-v2.ts`, `src/lib/campaign-engine.ts`, `src/lib/campaign-templates.ts`, `src/lib/reminder-engine.ts`, `src/lib/scheduler.ts`, `src/lib/segmentation-engine.ts`, `src/lib/proactive-ai.ts` (1 077 LOC), `src/lib/industry-proactive.ts` (2 418 LOC), `src/lib/safe-send-service.ts`, `src/lib/seed-scheduled-jobs.ts`.
- **6 automation families** (`AutomationRule.family`): `auto_reply`, `auto_ticket`, `auto_assign`, `auto_escalate`, `auto_flag`, `auto_notify`.
- **8 trigger types** (`AutomationRule.triggerType`): `message_received`, `message_flagged`, `conversation_assigned`, `no_reply_within`, `business_hours`, `keyword_match`, `pattern_match`, `ai_escalation`.
- **7 action types** (`AutomationRule.actions`): `reply`, `create_ticket`, `assign`, `escalate`, `flag`, `notify`, `send_webhook`, `round_robin`.
- **11 industry proactive configs** (`INDUSTRY_CONFIGS` registry, line 979): restaurant, medical_store, electronics, salon, real_estate, auto_service, travel, retail, agency, coaching, msme.

### 2.11 Integrations (POS sync, Razorpay, WhatsApp, Instagram, Google Maps, Porter, ONDC, IRP, ABHA, Firebase)

- **Prisma models (12):** `IntegrationConnection`, `IntegrationCredential`, `IntegrationFieldMapping`, `IntegrationSyncJob`, `IntegrationAuditLog`, `IntegrationUploadBatch`, `IntegrationSyncAlert`, `ExternalConnector`, `WebhookEndpoint`, `WebhookDelivery`, `ApiKey`, `FeatureFlag`, `CanonicalParty`, `CanonicalLedgerEntry`, `CanonicalInvoice`, `CanonicalItem`, `CanonicalProjectCostSummary` (5 canonical).
- **API routes (14 + 8 dev):** `/api/v1/integrations/{connections, connections/[id], connections/[id]/{test, sync, sync-jobs, upload-batches, field-mappings}, spreadsheet/mapping, spreadsheet/templates/[type], spreadsheet-upload, oauth/callback, google-sheets/{connect, callback}, webhook}` (14 routes), `/api/v1/dev/{connectors, connectors/[id], webhooks, webhooks/[id]/test, webhooks/deliveries, api-keys, ...}` (8 routes under `/dev`).
- **Dashboard tab:** `src/components/dashboard/tabs/integrations-tab.tsx` (2 905 LOC) — 3 sections: (1) Provider Catalog (5 cards: Tally, Zoho Books, Vyapar, Google Sheets, Excel), (2) Connected Integrations List, (3) Connection Detail Dialog with 5 sub-tabs (Overview, Sync History, Field Mappings, Audit Log, Upload History). Phase 2 adds: Spreadsheet Upload, Download Templates (4 templates: Ledger/Party/Budget/Item), Google Sheets OAuth flow, Apps Script snippet, Upload History.
- **Lib files (`src/lib/integrations/`, 13):** `alerting-service.ts`, `audit-log.ts`, `connection-service.ts`, `connector-interface.ts`, `credential-vault.ts`, `excel-connector.ts`, `feature-flag-service.ts`, `google-sheets-connector.ts`, `registry.ts`, `security-checklist.ts`, `sync-engine.ts`, `tool-layer.ts`, `upload-service.ts`. Plus `src/lib/connector-service.ts`, `src/lib/webhook-service.ts`, `src/lib/api-key-service.ts`, `src/lib/porter-service.ts`, `src/lib/gs1-india-client.ts`, `src/lib/pos-connectors.ts`.
- **5 supported providers** (`registry.ts`): `tally` (push+delta, not yet available), `zoho` (push+delta, not yet available), `vyapar` (push+delta, not yet available), `google_sheets` (push only, available ✓), `excel` (read-only, available ✓).
- **Encryption:** AES-256-GCM via `credential-vault.ts`, key from `INTEGRATIONS_ENCRYPTION_KEY` env var (production → swap to AWS KMS / GCP KMS / Azure Key Vault — abstracted via `credential-vault.ts` interface).
- **Canonical tables (5):** `CanonicalParty`, `CanonicalLedgerEntry`, `CanonicalInvoice`, `CanonicalItem`, `CanonicalProjectCostSummary` — unified shape for AI data access (queries ONLY these tables, never raw ERP tables).
- **Third-party services (see section 6 for detail):**
  - **Razorpay** — 8 routes + 2 lib files (razorpay-service.ts 877 LOC, razorpay-oauth.ts 189 LOC).
  - **WhatsApp Business API** — 6 routes + 6 lib files (whatsapp-service.ts 1 301 LOC, whatsapp-business-service.ts 504 LOC, whatsapp-commerce.ts, whatsapp-flows.ts, whatsapp-media.ts, whatsapp-multimodal.ts, whatsapp-templates.ts).
  - **Instagram Graph API** — 3 routes + `instagram-service.ts` (287 LOC).
  - **Firebase (Auth + FCM)** — 3 routes + 3 lib files.
  - **Google Maps** — `src/lib/geo-helper.ts`.
  - **Porter** — 11 delivery routes + `porter-service.ts` (701 LOC).
  - **ONDC** — `src/lib/kirana-ondc.ts` + `/api/v1/electronics/online-orders/pull-ondc`.
  - **IRP (e-invoice)** — `/api/v1/electronics/sales/[id]/e-invoice` + `/api/v1/electronics/sales/[id]/e-way-bill`.
  - **ABHA (Ayushman Bharat)** — 4 pharmacy routes + `src/lib/pharmacy-erp/abdm-service.ts` + `fhir-service.ts`.
  - **POS connectors** — 7 in `src/lib/plans.ts:POS_TYPES`: Tally, Vyapar, Petpooja, Marg, Zoho, UrbanPiper, CSV.
  - **GS1 India** — `src/lib/gs1-india-client.ts` (EAN lookup by barcode).

### 2.12 Analytics

- **Prisma models:** `AnalyticsEvent`, `SearchLog`, plus derived aggregates from `Conversation`, `Message`, `Ticket`, `TicketEvent`, `AutomationRuleExecution`, `AIAgentState`, `Broadcast`, `BroadcastRecipient`.
- **API routes (3):** `/api/v1/analytics/{overview, timeseries, topics}`, `/api/v1/insights`, `/api/v1/recommendations`. Plus admin analytics: `/api/v1/admin/analytics`, `/api/v1/admin/analytics/export`.
- **Dashboard tab:** `src/components/dashboard/tabs/analytics-tab.tsx`.
- **Lib files:** `src/lib/admin-service.ts` (479 LOC — `getAdminAnalytics`, `exportAnalyticsCsv`), `src/lib/customer-intelligence.ts`, `src/lib/customer-scoring.ts`, `src/lib/customer-data-service.ts`, `src/lib/lead-scoring.ts`, `src/lib/crm-capture.ts`, `src/lib/retention-service.ts` (336 LOC).
- **5 analytics sections** (AnalyticsSection union, `admin-service.ts:376`): `message_volume`, `ticket_metrics`, `automation_rules`, `ai_agent`, `broadcasts`, `summary` (6 sections total — `summary` is the CSV export shape).
- **AnalyticsEvent types** (used by `logEvent`): `query_received`, `query_answered`, `query_fallback`, `escalation_triggered`, `session_started`, `document_uploaded`, `sync_completed`, `whatsapp_message_sent`, `addon_purchased`, `industry_daily_actions_run`, `industry_weekly_actions_run`.

### 2.13 GST / Invoicing (UniversalInvoice + UniversalPayment + UniversalInvoiceItem + UniversalInvoiceTax)

- **Prisma models (4):** `UniversalInvoice`, `UniversalInvoiceItem`, `UniversalInvoiceTax`, `UniversalPayment`, `Invoice` (legacy).
- **API routes:** `/api/v1/invoices` (4 routes), `/api/v1/gst-config`, `/api/v1/gst-report`, `/api/v1/kirana/gst-report`, `/api/v1/salon/gst-report`, `/api/v1/restaurant/.../gst`, `/api/v1/msme/.../gst`, plus e-invoice routes under electronics.
- **Dashboard tab:** Inlined in vertical tabs (kirana, salon, restaurant, electronics, msme) — no dedicated GST tab.
- **Lib files:** `src/lib/gst-config.ts`, `src/lib/invoice-engine.ts`, `src/lib/invoice-pdf.ts`.
- **UniversalInvoice model (lines 1367-1432 of schema.prisma):**
  - Polymorphic `kind`: `invoice|credit_note|purchase_bill|quotation|estimate|proforma`.
  - Customer snapshot fields (immutable for GST audit): `customerName`, `customerPhone`, `customerEmail`, `customerGstin`, `customerAddress`, `customerState`.
  - Status: `draft|sent|viewed|partial|paid|void|cancelled`. PaymentStatus: `unpaid|partial|paid|overpaid`.
  - Payment method: `cash|upi|card|wallet|razorpay|cashfree|membership|loyalty|voucher|split`. `splitPaymentsJson` for split payments.
  - Money fields: `subtotalServices`, `subtotalProducts`, `subtotalDiscount`, `totalTaxable`, `cgstAmount`, `sgstAmount`, `igstAmount`, `cessAmount`, `roundOff`, `grandTotal`, `paidAmount`, `balanceDue`, `depositAdjusted`, `loyaltyEarned`.
  - E-invoice: `eInvoiceData` (JSON: `{irn, ackNo, ackDate, signedQrCode}` — India mandate for B2B ≥ ₹50 000).
  - Place-of-supply: `placeOfSupply` (state name), `isIntraState` (derived from supplier vs customer state).
  - Sequential FY-wise numbering: `invoiceNumber` (e.g. `INV/2025-26/0001`), auto-reset every April 1.
  - Per-line tax snapshot via `UniversalInvoiceItem` (immutable when master rates change — crucial for GST audit).
  - `UniversalInvoiceTax` per-line tax breakdown.
  - `UniversalPayment` for partial/split payments.

### 2.14 Admin Console (Phase 9 — existing 17 routes + 3289-line admin-tab.tsx)

- **Existing 17 admin routes** (full breakdown in section 3.1).
- **3 289-line `admin-tab.tsx`** (full breakdown in section 3.2).
- **Admin-relevant Prisma models** (full field lists in section 3.3): `TeamInvite`, `FeatureFlag`, `TenantPaymentConfig`, `AnalyticsEvent`, `AiActionProposal`, `AiActionLog`, `CopilotLearningPair`, `CopilotTenantBudget`, `CopilotTenantSkillMemory`, `TenantToolOverride`, `CopilotCapabilityEdge`, `AddOnPurchase`, `UsageAllowanceOverride`, `CustomerDataRequest`, `User`, `Tenant`, `Subscription`, `Session`.
- **Audit log patterns:**
  - `logEvent` in `api-helpers.ts:275-293` — writes one `AnalyticsEvent` row per call.
  - `AnalyticsEvent` model — every tenant event (query_received, query_answered, query_fallback, escalation_triggered, session_started, document_uploaded, sync_completed, whatsapp_message_sent, addon_purchased, industry_*_actions_run).
  - `AiActionLog` — every concrete AI Employee execution (decoupled from `AiActionProposal`).
  - `IntegrationAuditLog` — every integration connection/sync event.
  - `CopilotAgentTurn` — every Copilot tool call (unbypassable, executor logs).
  - `ChannelEvent` — channel lifecycle events.
  - `WebhookDelivery` — every webhook endpoint delivery attempt.
  - `CrmAuditLog` — real-estate-vertical audit log.

---

## 3. Admin-specific infrastructure (existing)

### 3.1 Existing 17 admin routes (full handler breakdown)

All 17 routes live under `src/app/api/v1/admin/` and are **owner-only** — every handler checks `if (ctx.user.role !== "owner") return errorResponse("Only the owner can ...", 403)`. The `AdminTab` React component additionally has a defensive `if (me.user.role !== "owner") return <NotAuthorized />` gate (line 516 of admin-tab.tsx).

| # | Route | Method | Handler summary | Inputs | Outputs |
|---|---|---|---|---|---|
| 1 | `/api/v1/admin/overview` | GET | `getAdminUsageOverview(ctx.tenant.id) + getTrialInfo(ctx.tenant.id)` in parallel | (none) | `{tenant: {id,name,businessType,planTier,status}, usage: AdminUsageOverview, trial: TrialInfo}` |
| 2 | `/api/v1/admin/usage` | GET | `getAdminUsageOverview(ctx.tenant.id)` | (none) | `AdminUsageOverview` (4 metrics + activeOverrides + recentPurchases + warnings + hardLimits) |
| 3 | `/api/v1/admin/analytics` | GET | `getAdminAnalytics(ctx.tenant.id, range)` | `?from=ISO&to=ISO` (default last 30 days, max 365) | `AdminAnalyticsResult` with 5 sections (messageVolume, ticketMetrics, automationRules, aiAgent, broadcasts) — each section includes `source` + `rowCount` |
| 4 | `/api/v1/admin/analytics/export` | GET | `getAdminAnalytics + exportAnalyticsCsv(section, data)` | `?section=X&from=ISO&to=ISO` (X ∈ message_volume/ticket_metrics/automation_rules/ai_agent/broadcasts/summary) | CSV file (text/csv + Content-Disposition: attachment) |
| 5 | `/api/v1/admin/subscription` | GET | `db.subscription.findUnique + getTrialInfo + getAiEmployeeTier(planTier)` | (none) | `{subscription, trial, aiTierConfig, isAiEmployeeTier, plans: PLAN_LIST, aiTiers: AI_EMPLOYEE_TIER_LIST}` |
| 6 | `/api/v1/admin/team` | GET | `listTeammates + db.session.findMany (active sessions) + countTeamSeats + getEffectiveLimit(team_seats)` | (none) | `{teammates: Teammate[] (with sessions[] + hasOpenSession flag), seatsUsed, seatsLimit}` |
| 7 | `/api/v1/admin/team/[id]/availability` | POST | `setAvailability(tenantId, userId, "available"|"away")` | `{availability: "available"\|"away"}` | `{teammate: Teammate}` — owner OR the teammate themselves can set |
| 8 | `/api/v1/admin/team/[id]/revoke` | POST | `invalidateUserSessions(tenantId, userId)` — sets `tokensInvalidAt = now()` | (none) | `{ok: true, tokensInvalidAt: ISO}` — owner-only, blocks self-revoke with 400 |
| 9 | `/api/v1/admin/billing/add-on` | POST | `purchaseAddOn({tenantId, metric, quantity, unitPriceInr?, notes?})` | `{metric: team_seats\|ai_usage\|broadcasts\|connected_channels, quantity: int+, unitPriceInr?: number, notes?: string}` | `{success, purchase, override, newEffectiveLimit, pricePerUnit, unitLabel}` |
| 10 | `/api/v1/admin/billing/add-on` | GET | lists available add-ons from `ADDON_PRICES` constant | (none) | `{addons: [{metric, unitPriceInr, unitLabel}]}` |
| 11 | `/api/v1/admin/billing/add-on/purchase` | POST | `createAddOnOrder({tenantId, metric, quantity, customerEmail, customerName, customerPhone})` — creates Razorpay order + AddOnPurchase(status=pending) | `{metric, quantity: int+}` | `AddOnPurchaseResponse` (with pre-populated `checkout` options for the Razorpay JS SDK — `key_id`, `order_id`, `amount`, `currency`, `prefill`, `notes`) |
| 12 | `/api/v1/admin/billing/add-on/verify` | POST | `verifyAddOnPayment({tenantId, razorpay_payment_id, razorpay_order_id, razorpay_signature})` — flips AddOnPurchase to `paid` + creates UsageAllowanceOverride | `{razorpay_payment_id, razorpay_order_id, razorpay_signature}` | `{verified: boolean, addOnPurchaseId, metric, quantity, amountInr, newEffectiveLimit, error?}` |
| 13 | `/api/v1/admin/customer-data-requests` | GET | `listCustomerDataRequests(tenantId, status?)` | `?status=pending\|fulfilled\|rejected\|needs_more_info` | `{requests: CustomerDataRequest[]}` (DPDP Act 2023 right-to-access / right-to-be-forgotten queue) |
| 14 | `/api/v1/admin/customer-data-requests/[id]` | POST | `fulfillCustomerDataRequest` OR `rejectCustomerDataRequest` (based on `action` body field) | `{action: "fulfill"\|"reject", notes?: string, reason?: string}` (reason required if reject) | `FulfillResponse` (with `deleteReport` showing counts of deleted rows by table) OR `RejectResponse` |
| 15 | `/api/v1/admin/retention/run` | POST | `runRetentionSweep(tenantId, maxAgeDays)` — hard-deletes conversations older than maxAgeDays | `{maxAgeDays: int 30-3650 (default 730 = 24 months)}` | `RetentionSweepResponse` ({conversationsDeleted, messagesDeleted, privateNotesDeleted, aiAgentStatesDeleted, errors, cutoffDate}) |
| 16 | `/api/v1/admin/asset-promotion/review-queue` | GET | `db.assetPromotion.findMany({status: "pending_review"})` — oldest first, take 50 | (none) | `{promotions: [...], total: number}` — per-tenant (not platform-wide — platform moderation is a future enhancement) |
| 17 | `/api/v1/admin/asset-promotion/[id]/approve` | POST | flips to approved + `refreshTenantTrustedStatus` + if scheduled-now calls `sendAssetPromotion` | (none) | `{promotion: {id, status, sentAt}, sendResult?}` — auto-sends if `scheduledAt` is null or past |
| 17b | `/api/v1/admin/asset-promotion/[id]/reject` | POST | flips to rejected + `refundWalletForPromo` if `costPaise > 0` | `{reason: string (1-500 chars)}` | `{promotion: {id, status, reviewReason}, newWalletBalance?}` — refunds wallet for paid promos |

### 3.2 admin-tab.tsx (3 289 lines) — section breakdown

The file is `src/components/dashboard/tabs/admin-tab.tsx`. Structure (sub-tabs, components, API calls):

**Top-level (lines 1-130):** Header comment block documenting all 9 backend routes + self-audit checks + color rules. Imports (lucide icons + shadcn/ui primitives + `api` client + `useAppStore` + `toast`).

**Sub-tab definitions (lines 396-403):**
```ts
type SubTab = "plans-usage" | "analytics" | "team-controls" | "data-requests"
const SUB_TABS = [
  { id: "plans-usage", label: "Plans & Usage", icon: LayoutDashboard },
  { id: "analytics", label: "Analytics", icon: BarChart3 },
  { id: "team-controls", label: "Team Controls", icon: Users },
  { id: "data-requests", label: "Data Requests", icon: FileText },
]
```

**Main `AdminTab` component (lines 511-587):**
- State: `const [sub, setSub] = useState<SubTab>("plans-usage")`
- Defensive gate: `if (me.user.role !== "owner") return <NotAuthorized />`
- Renders header + sub-tab nav + active sub-tab panel.

**Type definitions (lines 121-385):** All Phase 9 backend contracts mirrored client-side: `Phase9Metric`, `MetricUsageSummary`, `AdminUsageOverview`, `TrialInfo`, `OverviewResponse`, `AddonPrice`, `AddonPriceResponse`, `PurchaseResponse`, `AddOnPurchaseResponse`, `AddOnVerifyResponse`, `CustomerDataRequest`, `CustomerDataRequestsResponse`, `FulfillResponse`, `RetentionSweepResponse`, `Teammate`, `TeamResponse`, `AvailabilityResponse`, `RevokeResponse`, `AnalyticsResult` (with 5 sections), `AnalyticsSection`.

**Helper functions (lines 410-507):**
- `METRIC_LABELS` + `METRIC_UNIT_VERBS` (Record<Phase9Metric, string>)
- `initials(name)`, `formatRelativeTime(iso)`, `formatInr(amount)`, `progressBarColor(percent, isOverLimit)`, `formatMetricValue(metric, count)`, `metricSourceDescription(metric, summary)`, `toIsoDate(d)`, `startOfDay(d)`, `endOfDay(d)`.

**Sub-tab A — PlansAndUsageSection (lines 608-705):**
- State: `data: OverviewResponse|null`, `loading`, `error`, `buyDialogMetric: Phase9Metric|null`.
- API calls: `api.get<OverviewResponse>("/api/v1/admin/overview")` (line 618).
- Renders: `<TrialStateCard>`, `<PlanSummaryCard>`, 4× `<UsageMetricCard>`, `<WarningsAndLimits>`, `<ActiveOverridesCard>`, `<RecentPurchasesCard>`, `<BuyAddOnDialog>`.

**Sub-components for Plans & Usage:**
- `NotAuthorized()` (line 590) — defensive card.
- `TrialStateCard({trial})` (line 711) — amber card showing `trial.daysLeft` + trial plan name.
- `PlanSummaryCard(...)` (line 763) — tenant name, plan tier, monthly fee, included roles.
- `UsageMetricCard(...)` (line 810) — single metric (used / limit / remaining / percent), progress bar with color rules (emerald <80%, amber 80-99%, red ≥100%), collapsible Source section.
- `WarningsAndLimits(...)` (line 902) — amber warnings array + red hard-limits array.
- `ActiveOverridesCard({overrides})` (line 960) — table of `UsageAllowanceOverride` rows with reason + expiresAt + additionalLimit.
- `RecentPurchasesCard({purchases})` (line 1032) — table of recent `AddOnPurchase` rows with status badge.
- `PurchaseStatusBadge({status})` (line 1106) — paid=emerald, pending=amber, failed=red.
- `BuyAddOnDialog(...)` (line 1138) — 220+ lines, the Razorpay-backed add-on purchase flow:
  - State: `quantity`, `notes`, `prices: AddonPrice|null`, `loadingPrice`, `submitting`.
  - API calls: `api.get("/api/v1/admin/billing/add-on")` to load price catalogue (line 1161).
  - Loads Razorpay checkout SDK lazily on mount (line 1191-1199) — `https://checkout.razorpay.com/v1/checkout.js`.
  - `fallbackInstantPurchase` (line 1210) — falls back to Phase 9 instant-purchase (POST `/api/v1/admin/billing/add-on`) if the Razorpay-backed purchase route is unavailable.
  - Live mode (line 1275+): `api.post<AddOnPurchaseResponse>("/api/v1/admin/billing/add-on/purchase")` → opens Razorpay checkout with pre-populated options → on `payment.success` calls `api.post<AddOnVerifyResponse>("/api/v1/admin/billing/add-on/verify")` → calls `onPurchased()` to refresh.

**Sub-tab B — AnalyticsSection (lines 1537-1692):**
- State: `range: {from, to}`, `data: AnalyticsResult|null`, `loading`, `error`, `activeQuick: QuickRange | null`.
- API calls: `api.get<AnalyticsResult>("/api/v1/admin/analytics?from=...&to=...")` (line 1553).
- Export: `window.location.href = "/api/v1/admin/analytics/export?section=X&from=...&to=..."` (line 1585-1586) — 6 export buttons (one per section).
- Renders: date-range picker + quick-range buttons (7d/30d/90d/YTD) + 6 export buttons + 5 stacked section cards.

**Analytics sub-components:**
- `SectionLoading({label})` (line 1696), `SectionEmpty({message})` (line 1704), `SourceLine({source})` (line 1712) — collapsible "Counted from N rows" line, `RowCountBadge({count, label})` (line 1721).
- `MessageVolumeSection({data})` (line 1731) — byDay + byChannel + total.
- `TicketMetricsSection({data})` (line 1824) — open/inProgress/resolved/closed + avgTimeToFirstResponse + avgTimeToResolution.
- `StatusTile`, `ResponseTile`, `RecordBreakdown` (lines 1878-1962) — tiles for the ticket section.
- `AutomationRulesSection({data})` (line 1965) — sortable table of rules with `sortBy` state.
- `AiAgentSection({data})` (line 2085) — engagements + handOffs + customerMessages + engagementRate + handOffRate + byState.
- `StatTile` (line 2161).
- `BroadcastsSection({data})` (line 2186) — summary (total/sent/failed/delivered/read/stopped) + byChannel + byStatus.

**Sub-tab C — TeamControlsSection (lines 2294-2535):**
- State: `data: TeamResponse|null`, `loading`, `error`, `revokingId`, `pendingRevoke: Teammate|null`.
- API calls: `api.get<TeamResponse>("/api/v1/admin/team")` (line 2305).
- `setAvailability(teammate, availability)` — `api.post("/api/v1/admin/team/${id}/availability", {availability})` (line 2328).
- `confirmRevoke()` — `api.post<RevokeResponse>("/api/v1/admin/team/${t.id}/revoke")` (line 2342) inside an AlertDialog.
- Renders: seats summary card (with progress bar + color rules) + teammates table (Teammate × N rows) + AlertDialog for revoke confirmation.

**TeammateRow (line 2538):** Renders avatar + name + email + role badge + availability toggle (Available=emerald / Away=amber) + active-session dot (green=open, red=revoked, gray=none) + last-login relative time + kebab actions dropdown (Revoke session / Edit scope / Deactivate). Edit scope + Deactivate navigate to the Team tab via `useAppStore.getState().setDashboardTab("team")`.

**Sub-tab D — DataRequestsSection (lines 2752-3190):**
- State: `data`, `loading`, `error`, `processingId`, `pendingFulfill`, `pendingReject`.
- API calls: `api.get<CustomerDataRequestsResponse>("/api/v1/admin/customer-data-requests?status=pending")` (line 2767).
- `confirmFulfill()` — `api.post<FulfillResponse>("/api/v1/admin/customer-data-requests/${r.id}", {action: "fulfill", notes})` (line 2788) — shows deleteReport breakdown.
- `confirmReject()` — `api.post("/api/v1/admin/customer-data-requests/${r.id}", {action: "reject", reason})` (line 2838).
- `triggerRetentionSweep()` — `api.post<RetentionSweepResponse>("/api/v1/admin/retention/run", {maxAgeDays: 730})` (line 2856) — manual retention sweep button.
- Renders: header explaining DPDP + retention sweep button + table of pending requests (DataRequestRow × N).

**DataRequestRow (line 3193):** Renders requestType (export/delete) + customerContact (masked) + createdAt relative + status badge + Fulfill + Reject buttons. Fulfill dialog explains the export-then-mark-fulfilled flow.

### 3.3 Admin-relevant Prisma models (full field lists)

#### `Tenant` (lines 15-540 of schema.prisma — abbreviated, only admin-relevant fields)

```
id              String   @id @default(cuid())
name            String
businessType    String   @default("retail")    // 11 verticals + other
customSector    String?                          // free-text for "other"
planTier        String   @default("growth")    // student|starter|growth|professional|business|ai_chatbot|ai_assistant|ai_employee|ai_workforce
whatsappNumber  String?
city            String?
state           String?                         // Indian state for GST place-of-supply
gstin           String?                         // 15-digit GSTIN
legalName       String?
pan             String?
gstScheme       String   @default("regular")  // regular|composition|exempt
gstConfigJson   String?                         // per-business-type GST config
status          String   @default("active")   // active|suspended|cancelled
queryCountMonth Int      @default(0)
profileComplete Boolean  @default(false)      // 2-step auth — false until profile form completed
assetPromoTrusted    Boolean  @default(false) // true after 5 approved promos with no complaints
assetPromoSuspended  Boolean  @default(false) // true on 10+ reports in 7 days
subType                String?                // for medical_store: null=pharmacy, "clinic", "small_hospital"
msmeSubType            String?                // for msme: manufacturing|trading|services
msmeActivityTypes      String?                // JSON array
createdAt, updatedAt
```

#### `User` (full model, lines 549-600)

```
id              String    @id @default(cuid())
tenantId        String
email           String    @unique
hashedPassword  String?
name            String?
role            String    @default("owner") // owner|admin|viewer
preferredLocale String    @default("en")    // en|hi|bn|te|mr|ta|gu|ur|kn|or|pa|ml|as|bho (14 langs)
lastLogin       DateTime?
createdAt       DateTime  @default(now())
updatedAt       DateTime  @updatedAt
// Phase 2 — Team collaboration scoping
scope              String?   // JSON: UserScope
isActive           Boolean   @default(true)
invitedBy          String?   // userId
invitedAt          DateTime?
// Phase 9 — Admin Console — availability + instant revocation
availability       String    @default("available")  // available|away — respected by round-robin
tokensInvalidAt    DateTime?                        // when set, tokens issued BEFORE this are invalid (instant revoke)
// Phase 11 — Firebase Auth
firebaseUid        String?   @unique
// Relations
tenant             Tenant    @relation(...)
sessions           Session[]
assignedConversations   Conversation[]  @relation("ConversationAssignee")
assignedByConversations Conversation[]  @relation("ConversationAssigner")
sentMessages           Message[]        @relation("MessageSender")
privateNotes           PrivateNote[]   @relation("PrivateNoteAuthor")
conversationReads      ConversationRead[]
teamInvitesSent        TeamInvite[]    @relation("TeamInviter")
aiCopilotSessions      AICopilotSession[]
@@index([tenantId])
```

#### `TeamInvite` (lines 1077-1099)

```
id              String   @id @default(cuid())
tenantId        String
email           String
role            String   @default("admin")  // owner|admin|viewer
scope           String?  // JSON: same shape as User.scope
invitedBy       String   // userId
status          String   @default("pending")  // pending|accepted|expired
token           String   @unique             // invite token
expiresAt       DateTime                     // 7-day TTL (team-service.ts:INVITE_TTL_MS)
acceptedAt      DateTime?
acceptedByUserId String?
createdAt       DateTime @default(now())
updatedAt       DateTime @updatedAt
// Relations
tenant          Tenant   @relation(...)
inviter         User     @relation("TeamInviter", fields: [invitedBy], references: [id], onDelete: Cascade)
@@index([tenantId])
@@index([email])
@@index([token])
@@index([status])
```

#### `FeatureFlag` (lines 7687-7698)

```
id              String   @id @default(cuid())
tenantId        String
flag            String   // "integrations" | "ai_data_tools" | ...
enabled         Boolean  @default(false)
createdAt       DateTime @default(now())
updatedAt       DateTime @updatedAt
@@unique([tenantId, flag])
@@index([tenantId])
@@index([flag])
```

#### `TenantPaymentConfig` (lines 8260-8285)

```
id                        String   @id @default(cuid())
tenantId                  String   @unique
gateway                   String   @default("razorpay")  // razorpay|cashfree|stripe
mode                      String   @default("test")      // test|live
keyIdEncrypted            String?                          // AES-256-GCM encrypted
keySecretEncrypted        String?
webhookSecretEncrypted    String?
accessTokenEncrypted      String?                         // 90-day TTL
accessTokenExpiresAt      DateTime?
refreshTokenEncrypted      String?                        // 180-day TTL
refreshTokenExpiresAt     DateTime?
publicToken               String?                         // rzp_test_oauth_XXXX — safe to expose to client
razorpayAccountId         String?                         // acc_Dhk2qDbmu6FwZH
oauthScope                String?                         // read_only|read_write|rx_read_write
authorizedAt              DateTime?
status                    String   @default("active")     // active|revoked|invalid|pending
createdAt, updatedAt
tenant                    Tenant   @relation(...)
@@index([tenantId])
```

#### `Subscription` (lines 1314-1335)

```
id                 String    @id @default(cuid())
tenantId           String    @unique
plan               String    @default("growth")  // student|starter|growth|professional|business|ai_chatbot|ai_assistant|ai_employee|ai_workforce
status             String    @default("trialing") // trialing|active|halted|cancelled
amount             Float     @default(999)
currency           String    @default("INR")
currentPeriodStart DateTime  @default(now())
currentPeriodEnd   DateTime?
trialEndsAt        DateTime?                     // Phase 9 — explicit trial-end timestamp
createdAt          DateTime  @default(now())
updatedAt          DateTime  @updatedAt
tenant             Tenant    @relation(...)
invoices           Invoice[]
@@index([tenantId])
```

#### `AddOnPurchase` (lines 7382-7412)

```
id              String   @id @default(cuid())
tenantId        String
metric          String   // team_seats|ai_usage|broadcasts|connected_channels
quantity        Int
amountInr       Float
status          String   @default("pending")  // pending|paid|failed
appliesToMonthKey String                       // "2026-08"
notes           String?
razorpayOrderId    String?                      // Phase 11
razorpayPaymentId  String?
razorpaySignature  String?
paidAt             DateTime?
createdAt       DateTime @default(now())
tenant          Tenant   @relation(...)
@@index([tenantId])
@@index([appliesToMonthKey])
@@index([metric])
@@index([status])
@@index([razorpayOrderId])
```

#### `UsageAllowanceOverride` (lines 7421-7436)

```
id              String   @id @default(cuid())
tenantId        String
metric          String   // team_seats|ai_usage|broadcasts|connected_channels
additionalLimit Int
reason          String?  // "purchased" | "granted" | "trial"
expiresAt       DateTime? // null = never expires; if set, only counts when > now
createdAt       DateTime @default(now())
tenant          Tenant   @relation(...)
@@index([tenantId])
@@index([metric])
```

#### `CustomerDataRequest` (lines 7453-7472)

```
id              String   @id @default(cuid())
tenantId        String
customerIdentifierHash String                       // SHA-256 of phone/email
requestType     String   // export|delete
customerContact String
status          String   @default("pending")      // pending|fulfilled|rejected|needs_more_info
ownerNotes      String?
fulfilledAt     DateTime?
fulfilledBy     String?
createdAt       DateTime @default(now())
updatedAt       DateTime @updatedAt
tenant          Tenant   @relation(...)
@@index([tenantId])
@@index([customerIdentifierHash])
@@index([status])
@@index([createdAt])
```

#### `AnalyticsEvent` (lines 945-958)

```
id         String   @id @default(cuid())
tenantId   String
chatbotId  String?
eventType  String  // query_received|query_answered|query_fallback|escalation_triggered|session_started|document_uploaded|sync_completed|whatsapp_message_sent|addon_purchased|industry_daily_actions_run|industry_weekly_actions_run
properties String  // JSON
createdAt  DateTime @default(now())
tenant     Tenant  @relation(...)
@@index([tenantId])
@@index([eventType])
@@index([createdAt])
```

#### `AiActionProposal` (lines 6140-6184)

```
id           String    @id @default(cuid())
tenantId     String
roleId       String?     // which AI Employee role proposed this (R1-R7)
proposalType String      // broadcast|reminder|reorder|followup|insight|recommendation|refund|campaign|invoice
title        String
description  String
actionData   String      // JSON: the full action payload
status       String    @default("pending")  // pending|approved|rejected|executed|expired
autonomyTier Int       @default(2)           // 0=autonomous, 1=notify_only, 2=approval_gated
behaviorMode String    @default("automated") // automated|predictive|responsive
priority     String    @default("medium")     // low|medium|high|urgent
reasoningTrace String?                        // JSON
approvedBy   String?
approvedAt   DateTime?
executedAt    DateTime?
result       String?
createdAt    DateTime  @default(now())
updatedAt    DateTime  @updatedAt
// Phase C — Proactive AI via ASSET push
proactiveActionType  String?   // inquiry_spike_promo|low_stock_substitute_promo|customer_winback|cross_business_copromo
targetConsumerIds    String?   // JSON array of AssetConsumer IDs
draftedPromoJson     String?
draftedMessageText   String?
estimatedCostPaise   Int      @default(0)
estimatedReach       Int      @default(0)
estimatedConversionPct Float  @default(0)
// Phase F4 — per-action ROI tracking
estimatedValuePaise  Int      @default(0)
ownerApprovedAt      DateTime?
ownerRejectedAt      DateTime?
rejectionReason      String?
executionResultJson  String?
tenant Tenant @relation(...)
@@index([tenantId])
@@index([status])
@@index([priority])
@@index([roleId])
@@index([behaviorMode])
@@index([proactiveActionType, status])
```

#### `AiActionLog` (lines 6324-6348)

```
id         String   @id @default(cuid())
tenantId   String
roleId     String?  // R1-R7
proposalId String?  // linked AiActionProposal (null for direct calls)
actionType String   // broadcast|reminder|reorder|followup|insight|recommendation|segment_change|role_toggle|invoice|refund|campaign
behaviorMode String  @default("automated")  // automated|predictive|responsive
authorityTier String  @default("autonomous") // autonomous|notify_only|approval_gated
reasoningTrace String?                        // JSON: {dataUsed, decision, rationale}
result     String?
duration   Int      @default(0)  // ms
createdAt  DateTime @default(now())
tenant     Tenant @relation(...)
@@index([tenantId])
@@index([proposalId])
@@index([actionType])
@@index([roleId])
@@index([behaviorMode])
@@index([createdAt])
```

#### `CopilotLearningPair` (lines 11939-11956)

```
id              String   @id @default(cuid())
tenantId        String
userId          String
sessionId       String
messageId       String   // the AICopilotMessage that got thumbs-down
rejectedText    String   // the assistant response that was rejected
preferredText   String?  // the user's correction (if they followed up) or null
rejectedToolCalls String? // JSON
scoreDelta      Float?   // LLM-judge score difference (preferred - rejected)
status          String   @default("pending")  // pending|applied|discarded
appliedToOverrideId String?  // the TenantToolOverride.id that was updated
createdAt       DateTime @default(now())
updatedAt       DateTime @updatedAt
tenant          Tenant   @relation("TenantCopilotLearningPairs", ...)
@@index([tenantId, status])
@@index([sessionId])
```

#### `CopilotTenantBudget` (lines 10974-10985)

```
id                    String   @id @default(cuid())
tenantId              String   @unique
monthlyTokenCap       Int      @default(500000)  // ~500k tokens/month default
tokensUsedThisMonth   Int      @default(0)
failClosedVerticals   String?  // CSV e.g. "pharmacy,retail_pos" — over-budget tenants in these verticals get fail-closed
lastResetAt           DateTime @default(now())    // reset monthly (lazy)
createdAt             DateTime @default(now())
updatedAt             DateTime @updatedAt
tenant                Tenant   @relation("TenantCopilotBudget", ...)
@@index([tenantId])
```

#### `CopilotTenantSkillMemory` (lines 10904-10915)

```
id         String   @id @default(cuid())
tenantId   String
skillSlug  String   // FK to CopilotTool.slug
facts      String   // JSON
learnedAt  DateTime @default(now())
updatedAt  DateTime @updatedAt
tool       CopilotTool @relation(...)
tenant     Tenant   @relation("TenantSkillMemory", ...)
@@unique([tenantId, skillSlug])
@@index([tenantId])
```

#### `TenantToolOverride` (lines 10885-10898)

```
id                String   @id @default(cuid())
tenantId          String
toolSlug          String
enabled           Boolean  @default(true)
customDescription String?
customExamples    String?  // JSON
createdAt         DateTime @default(now())
updatedAt         DateTime @updatedAt
tool              CopilotTool @relation(fields: [toolSlug], references: [slug], onDelete: Cascade)
tenant            Tenant   @relation("TenantToolOverrides", fields: [tenantId], references: [id], onDelete: Cascade)
@@unique([tenantId, toolSlug])
@@index([tenantId])
```

#### `CopilotCapabilityEdge` (lines 10868-10879)

```
id          String   @id @default(cuid())
fromToolId  String
toToolId    String
relation    String   // "prerequisite" | "produces" | "consumes"
createdAt   DateTime @default(now())
fromTool    CopilotTool @relation("EdgeFrom", fields: [fromToolId], references: [id], onDelete: Cascade)
toTool      CopilotTool @relation("EdgeTo",   fields: [toToolId],   references: [id], onDelete: Cascade)
@@unique([fromToolId, toToolId, relation])
@@index([fromToolId])
@@index([toToolId])
```

#### `CopilotTool` (lines 10834-10866 — for reference)

```
id                    String   @id @default(cuid())
slug                  String   @unique
name                  String
description           String
vertical              String?  // Restaurant|Retail|Salon|...|Coaching|null=cross-vertical
inputSchema           String   // JSON Schema (strict)
outputSchema          String?
preconditions         String?  // JSON
handlerRef            String   // "api/v1/asset-promotions#create" | "service:..." | "terminal:..."
method                String   @default("service") // POST|GET|service|terminal
path                  String?
destructive           Boolean  @default(false)
requiresConfirmation  Boolean  @default(false)
examples             String?  // JSON
successCheck          String?
costEstimate          Int      @default(1)
enabled               Boolean  @default(true)
rbacRoles             String?  // CSV of allowed roles; null = everyone
createdAt, updatedAt
edgesFrom             CopilotCapabilityEdge[] @relation("EdgeFrom")
edgesTo               CopilotCapabilityEdge[] @relation("EdgeTo")
tenantOverrides       TenantToolOverride[]
tenantSkillMemory     CopilotTenantSkillMemory[]
@@index([vertical, enabled])
@@index([slug])
```

#### `CopilotPendingApproval` (lines 10943-10957)

```
id          String    @id @default(cuid())
sessionId   String
tenantId    String
userId      String
proposal    String    // JSON — the plan + preview artifact
status      String    @default("pending") // pending|approved|rejected|expired
decidedBy   String?
decidedAt   DateTime?
expiresAt   DateTime?
createdAt   DateTime  @default(now())
tenant      Tenant    @relation("TenantPendingApprovals", ...)
@@index([tenantId, status])
@@index([sessionId])
```

#### `CopilotAgentTurn` (lines 10919-10935)

```
id          String   @id @default(cuid())
sessionId   String
tenantId    String
userId      String
role        String   // user|assistant|tool|system
content     String?
toolCalls   String?  // JSON array of {tool, args, result, durationMs, cost}
stateHash   String?
cost        Int      @default(0)
latencyMs   Int      @default(0)
iteration   Int      @default(0)
createdAt   DateTime @default(now())
tenant      Tenant   @relation("TenantAgentTurns", ...)
@@index([sessionId, createdAt])
@@index([tenantId, createdAt])
```

### 3.4 Existing audit log / event log patterns

| Pattern | File | What it logs | Table |
|---|---|---|---|
| `logEvent({...})` | `src/lib/api-helpers.ts:275-293` | Generic tenant events (query/sync/whatsapp/etc.) | `AnalyticsEvent` |
| `AnalyticsEvent` | `prisma/schema.prisma:945` | Per-tenant event with `eventType` + `properties` JSON | (same) |
| `AiActionLog` | `prisma/schema.prisma:6324` | Every concrete AI Employee execution (decoupled from AiActionProposal) — `actionType`, `behaviorMode`, `authorityTier`, `reasoningTrace`, `result`, `duration` | `AiActionLog` |
| `AiActionProposal` | `prisma/schema.prisma:6140` | AI Employee proposal lifecycle (pending→approved→executed) — `proactiveActionType`, `targetConsumerIds`, `estimatedCostPaise`, `estimatedValuePaise` (Phase F4 ROI) | `AiActionProposal` |
| `AgentAction` | `prisma/schema.prisma:8228` | Tool execution audit (per Copilot round) — `toolName`, `args`, `resultSuccess`, `resultError`, `resultData`, `confirmed`, `durationMs`, `llmModel`, `roundIndex` | `AgentAction` |
| `CopilotAgentTurn` | `prisma/schema.prisma:10919` | Per-session Copilot turn log — `toolCalls` JSON, `cost`, `latencyMs`, `iteration` | `CopilotAgentTurn` |
| `CopilotPendingApproval` | `prisma/schema.prisma:10943` | Destructive action approval flow | `CopilotPendingApproval` |
| `CopilotLearningPair` | `prisma/schema.prisma:11939` | Self-learning (thumbs-down + correction) | `CopilotLearningPair` |
| `IntegrationAuditLog` | `prisma/schema.prisma:7617` | Integration connection/sync events — `actor`, `action`, `beforeState`, `afterState` | `IntegrationAuditLog` |
| `ChannelEvent` | `prisma/schema.prisma:1039` | Channel lifecycle (connect/disconnect/QR/sync/error) | `ChannelEvent` |
| `WebhookDelivery` | `prisma/schema.prisma:7280` | Every webhook endpoint delivery attempt — `status`, `responseCode`, `attempts`, `nextRetryAt` | `WebhookDelivery` |
| `CrmAuditLog` | `prisma/schema.prisma` (real_estate vertical) | Real-estate-vertical audit log | `CrmAuditLog` |
| `TicketEvent` | `prisma/schema.prisma:7180` | Ticket lifecycle (created/assigned/status_changed/...) | `TicketEvent` |
| `AutomationRuleExecution` | `prisma/schema.prisma:1289` | Every automation rule fire — `success`, `errorMessage`, `triggerDetails`, `actionResult` | `AutomationRuleExecution` |
| `ConversationRead` | `prisma/schema.prisma:1149` | Per-user per-conversation read state (inbox unread counts) | `ConversationRead` |

---

## 4. Team + RBAC inventory

### 4.1 `User` model

Full field list — see section 3.3 above. Admin-relevant fields:
- `role` — `owner | admin | viewer` (default `owner`).
- `scope` (JSON `UserScope`) — `null` for owner-equivalent (no restrictions); for admin/viewer carries 6 capability flags:
  - `allowedChannelIds: string[] | null` — null = all channels; array = restrict to those channel IDs.
  - `allowedLabelIds: string[] | null` — null = all labels.
  - `maskPhoneNumbers: boolean` — if true, phone numbers are masked in inbox + contacts (server returns already-masked).
  - `canSendReplies: boolean` (default true) — false → cannot send inbox replies (notes always allowed).
  - `canManageTeam: boolean` (default false) — true → can manage other teammates.
  - `canUseBulkActions: boolean` (default true) — false → cannot use bulk label/assign/archive.
- `isActive` (default true) — set to false on `removeTeammate` (SOFT DELETE — preserves message attribution + private note authorship).
- `invitedBy`, `invitedAt` — Phase 2 invite metadata.
- `availability` (default "available") — Phase 9, respected by round-robin assignment.
- `tokensInvalidAt` — Phase 9 instant-revocation timestamp.
- `firebaseUid` (unique, nullable) — Phase 11 Firebase Auth link.

### 4.2 `TeamInvite` model

Full field list — see section 3.3 above. Notable:
- `status` lifecycle: `pending` → `accepted` (on `acceptInvite`) OR `expired` (on `revokeInvite` or 7-day TTL expiry).
- `token` — unique magic-link token, embedded in the shareable URL the owner DMs to the invitee.
- `expiresAt` — 7-day TTL (`team-service.ts:INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000`).
- `acceptedByUserId` — populated on accept, links to the new User row.

### 4.3 Role / scope checks across the codebase

| Check pattern | File count | First 10 file paths |
|---|---:|---|
| `.role !== "owner"` | **46 files** | `src/lib/round-robin.ts`, `src/app/api/v1/channels/whatsapp-business/connect/route.ts`, `src/app/api/v1/channels/whatsapp-business/[id]/send-template/route.ts`, `src/app/api/v1/channels/whatsapp-business/[id]/templates/route.ts`, `src/app/api/v1/channels/whatsapp-business/upgrade/route.ts`, `src/app/api/v1/team/[id]/route.ts`, `src/app/api/v1/team/route.ts`, `src/app/api/v1/team/invites/route.ts`, `src/app/api/v1/integrations/spreadsheet-upload/route.ts`, `src/app/api/v1/integrations/google-sheets/connect/route.ts` |
| `.role === "owner"` | **2 files** | `src/lib/inbox-service.ts`, `src/lib/team-service.ts` |
| `.role !== "admin"` | 0 | (no `admin`-only gates — admin role gates via `canManageTeam` flag instead) |
| `allowedChannelIds` | **12 files** | `src/lib/inbox-service.ts`, `src/lib/team-service.ts`, `src/lib/store.ts`, `src/lib/api-helpers.ts`, `src/lib/api-client.ts`, `src/lib/round-robin.ts`, `src/app/api/v1/team/[id]/route.ts`, `src/app/api/v1/team/route.ts`, `src/app/api/v1/inbox/conversations/bulk/route.ts`, `src/app/api/v1/inbox/conversations/[id]/reply/route.ts`, `src/app/api/v1/inbox/conversations/route.ts`, `src/app/api/v1/inbox/contacts/merge/route.ts` |
| `maskPhoneNumbers` | 12 (same as above) | (defined in `api-helpers.ts:44`, `api-client.ts:238`, `team-service.ts:25`) |
| `canSendReplies` | 12 (same) | checked in `inbox/conversations/[id]/reply/route.ts` |
| `canManageTeam` | 12 (same) | checked in `team/route.ts` and `team/[id]/route.ts` |
| `canUseBulkActions` | 12 (same) | checked in `inbox/conversations/bulk/route.ts` and `inbox/contacts/merge/route.ts` |

### 4.4 `/api/v1/admin/team` handlers (existing Phase 9 admin-team routes)

- **GET `/api/v1/admin/team`** (line 1-66 of `route.ts`):
  - Owner-only (403 for non-owners).
  - Calls `listTeammates(tenantId)` (returns all active + inactive Users on the tenant).
  - For each teammate, queries active (non-expired) `Session` rows via `db.session.findMany({where: {userId: {in: userIds}, expiresAt: {gt: new Date()}}})`.
  - Computes `hasOpenSession` per teammate: `sessions.length > 0 && (!tokensInvalidAt || tokensInvalidAt > now)`.
  - Returns `{teammates: Teammate[] (with sessions[] + hasOpenSession), seatsUsed, seatsLimit}`.
  - `seatsLimit` comes from `getEffectiveLimit(tenantId, "team_seats")` (live-imported from `usage-service-v2`).

- **POST `/api/v1/admin/team/[id]/availability`** (39 LOC):
  - Body schema: `{availability: "available" | "away"}` (zod-validated).
  - Owner OR the teammate themselves can set (403 otherwise).
  - Calls `setAvailability(tenantId, userId, availability)` — updates `User.availability`.
  - Returns `{teammate: Teammate}` — the updated row.

- **POST `/api/v1/admin/team/[id]/revoke`** (39 LOC):
  - Owner-only (403 for non-owners).
  - Defensive: blocks self-revoke with `if (userId === ctx.user.id) return errorResponse("Use /auth/logout to end your own session", 400)` — prevents owner lockouts.
  - Calls `invalidateUserSessions(tenantId, userId)` — sets `User.tokensInvalidAt = now()`. Any token the teammate is using is rejected on their NEXT API call (within milliseconds), forcing their open browser session back to the login page.
  - Returns `{ok: true, tokensInvalidAt: ISO}`.
  - **NOT** the same as `removeTeammate` (soft delete) — does NOT change role/scope/isActive. Useful for "I think their laptop was stolen" or "rotate credentials" without losing the teammate's account.

### 4.5 Existing `/api/v1/team/*` handlers (non-admin, used by `team-tab.tsx`)

- **GET `/api/v1/team`** — any authenticated teammate can list (for assignment purposes). Returns `{teammates, me: {id, role, scope}}`.
- **POST `/api/v1/team`** — owner-only. Body `{email, role, scope?}`. Calls `inviteTeammate` (creates `TeamInvite` with 7-day TTL token + shareable URL).
- **PATCH `/api/v1/team/[id]`** — owner-only. Updates role/scope/isActive.
- **DELETE `/api/v1/team/[id]`** — owner-only (cannot delete self). Soft-delete via `removeTeammate` (sets isActive=false).
- **GET `/api/v1/team/invites`** — owner-only. Lists pending invites.
- **DELETE `/api/v1/team/invites?inviteId=X`** — owner-only. `revokeInvite` (marks expired).
- **POST `/api/v1/team/invites/accept`** — public endpoint (uses invite token in body). Calls `acceptInvite` → creates new User → returns auth JWT + sets cookie.
- **GET `/api/v1/team/invite/[token]`** — public endpoint. Validates the invite token + returns invite details (tenant name, role, scope) for the accept-page UI.

---

## 5. Billing + subscription inventory

### 5.1 `Subscription` model (full field list — see section 3.3 above)

### 5.2 Plan tiers

#### 5 base plans (`PLANS`, `src/lib/plans.ts:38-218`)

| Plan | Monthly | Annual | Queries | Chatbots | Doc pages | POS | WhatsApp | Custom branding | API | White-label | Priority support | ASSET promo sends |
|---|---:|---:|---:|---:|---:|---:|---|---|---|---|---|---:|
| student / SSIP | ₹0 | ₹0 | 100 | 1 | 10 | 0 | ✗ | ✗ | ✗ | ✗ | ✗ | 100 |
| starter | ₹499 | ₹4 999 | 500 | 1 | 20 | 0 | ✗ | ✗ | ✗ | ✗ | ✗ | 100 |
| growth (popular) | ₹999 | ₹9 999 | 3 000 | 1 | 50 | 0 | ✓ | ✓ | ✗ | ✗ | ✗ | 500 |
| professional | ₹1 999 | ₹19 999 | 10 000 | 3 | unlimited | 1 | ✓ | ✓ | ✗ | ✗ | ✓ | 2 000 |
| business | ₹4 999 | ₹49 999 | 50 000+ | unlimited | unlimited | 3 | ✓ | ✓ | ✓ | ✓ | ✓ | 5 000 |

#### 4 AI Employee add-on tiers (`AI_EMPLOYEE_TIERS`, lines 533-689)

| Tier | Monthly | Annual | Queries | Chatbots | Channels | Roles included | Team seats | AI calls / mo | ASSET sends | Storage | White-label | API | Broadcasts | Content gen |
|---|---:|---:|---:|---:|---:|---|---:|---:|---:|---|---|---|---:|---:|
| ai_chatbot | ₹999 | ₹9 999 | 1 000 | 1 | 1 | R1 | 1 | 1 500 | 200 | 100 MB | ✗ | ✗ | 0 | 10 |
| ai_assistant (popular) | ₹1 999 | ₹19 999 | 5 000 | 2 | 2 | R1+R3+R6 | 3 | 7 500 | 1 000 | 500 MB | ✗ | ✗ | 50 | 100 |
| ai_employee | ₹3 999 | ₹39 999 | 20 000 | 5 | 3 | R1-R7 (all 7) | 5 | 30 000 | 5 000 | 5 GB | ✗ | ✗ | 500 | 500 |
| ai_workforce | ₹7 999 | ₹79 999 | unlimited | unlimited | 5 | R1-R7 (all 7) | 20 | unlimited | 10 000 | unlimited | ✓ | ✓ | unlimited | unlimited |

#### 4 usage add-ons (`USAGE_ADDONS`, lines 725-758)

| ID | Name | Unit | Price | Metric key |
|---|---|---|---:|---|
| extra_broadcasts | Extra Broadcasts | message | ₹0.5 | broadcasts |
| ai_content_generation | AI Content Generation | generation | ₹2 | content_generation |
| voice_queries | Voice Queries (future) | query | ₹1 | voice_queries |
| extra_storage | Extra Storage | GB-month | ₹100 | storage_mb |

#### 3 bundles (`BUNDLES`, lines 88-130)

`starter-bundle` (₹699/mo, Growth AI Chatbot + Basic Sync), `growth-bundle` (₹1 499/mo, Professional + Standard Sync, popular), `power-bundle` (₹3 499/mo, Business + Pro Sync).

#### Phase 9 add-on pricing (`ADDON_PRICES`, `usage-service-v2.ts:615`)

| Metric | Unit price | Unit label |
|---|---:|---|
| team_seats | ₹499 | seat / month |
| ai_usage | ₹199 | 1000 calls |
| broadcasts | ₹99 | 100 messages |
| connected_channels | ₹299 | channel / month |

### 5.3 Razorpay routes (existing)

| # | Route | Method | Lib function called | Inputs | Outputs |
|---|---|---|---|---|---|
| 1 | `/api/v1/billing/razorpay/create` | POST | `createSubscription(tenantId, plan, billingCycle)` | `{plan, billingCycle: "monthly"\|"annual"}` | `{subscriptionId, short_url}` (Razorpay subscription id + checkout URL) |
| 2 | `/api/v1/billing/razorpay/verify` | POST | `verifyPayment(paymentId, signature, subscriptionId)` | `{razorpay_payment_id, razorpay_subscription_id, razorpay_signature}` | `{verified: boolean}` (HMAC-SHA256 verification of the checkout signature) |
| 3 | `/api/v1/billing/razorpay/webhook` | POST | `handleWebhook(body, signature)` | (Razorpay webhook payload + `X-Razorpay-Signature` header) | `{event, processed: boolean}` (dispatches `subscription.charged`, `payment.failed`, `subscription.cancelled`) |
| 4 | `/api/v1/billing/razorpay/oauth/start` | GET | `getOAuthStartUrl(state)` | (none) | `{authUrl}` — redirects to `https://auth.razorpay.com/authorize?client_id=...` |
| 5 | `/api/v1/billing/razorpay/oauth/callback` | GET | `exchangeCodeForTokens(code) + persistOAuthTokens(...)` | `?code=...&state=...` | encrypts + persists access_token (90-day TTL) + refresh_token (180-day TTL) to `TenantPaymentConfig`, redirects to dashboard |
| 6 | `/api/v1/billing/razorpay/oauth/status` | GET | `getTenantPaymentConfig(tenantId)` | (none) | `{connected: boolean, mode: "test"\|"live", publicToken?, accountId?, authorizedAt?}` |
| 7 | `/api/v1/billing/razorpay/oauth/disconnect` | POST | `disconnectPaymentGateway(tenantId)` | (none) | `{ok: true}` — sets TenantPaymentConfig.status = "revoked" |
| 8 | `/api/v1/billing/razorpay/keys` | POST | `persistManualKeys(tenantId, keyId, keySecret)` | `{keyId, keySecret, webhookSecret?}` | `{ok: true}` — manual key entry path (dev fallback for tenants without OAuth) |
| 9 | `/api/v1/billing/subscription` | GET/POST | `Subscription` CRUD + plan change | `{plan, billingCycle}` | subscription record + auto-activates/deactivates AI Employee roles on tier change |
| 10 | `/api/v1/billing/usage` | GET | `getUsageSummary(tenantId)` | (none) | per-metric used/limit + projected overage cost |
| 11 | `/api/v1/admin/billing/add-on` | GET/POST | (see section 3.1 #9 + #10) | (Phase 9 instant purchase) | (see section 3.1) |
| 12 | `/api/v1/admin/billing/add-on/purchase` | POST | (see section 3.1 #11) | (Razorpay-backed purchase) | (see section 3.1) |
| 13 | `/api/v1/admin/billing/add-on/verify` | POST | (see section 3.1 #12) | (signature verify) | (see section 3.1) |
| 14 | `/api/v1/admin/subscription` | GET | (see section 3.1 #5) | (none) | (see section 3.1) |
| 15 | `/api/v1/coaching/fees/razorpay-webhook` | POST | coaching-specific webhook for fee installment payments | (Razorpay payload) | flips CoachingFeeRecord.status to `paid` |

### 5.4 Add-on purchase flow (Phase 11 Razorpay-backed)

Step-by-step (as implemented in `BuyAddOnDialog` — `admin-tab.tsx:1138-1480`):

1. **Owner clicks "Buy"** on a UsageMetricCard → `setBuyDialogMetric(metric)` → opens `BuyAddOnDialog`.
2. **Dialog mounts** → loads price catalogue via `GET /api/v1/admin/billing/add-on` → finds the price for the metric → displays unit price + unit label in the header. Also lazily loads the Razorpay checkout SDK (`https://checkout.razorpay.com/v1/checkout.js`).
3. **Owner sets quantity** (positive integer) + optional notes.
4. **Owner clicks "Purchase"**:
   - **Live mode** (env vars set): `POST /api/v1/admin/billing/add-on/purchase` → returns `AddOnPurchaseResponse` with `checkout: {key_id, order_id, amount, currency, name, prefill, notes}` → opens Razorpay checkout modal with the pre-populated options.
   - **On `payment.success`** in the Razorpay modal: client calls `POST /api/v1/admin/billing/add-on/verify` with `{razorpay_payment_id, razorpay_order_id, razorpay_signature}` → backend `verifyAddOnPayment` checks the HMAC signature → flips `AddOnPurchase.status` to "paid" + creates `UsageAllowanceOverride` → returns `{verified: true, newEffectiveLimit}` → toast success + `onPurchased()` callback triggers overview refresh.
   - **On `payment.failed` / modal close**: no-op (the AddOnPurchase stays in "pending" state — the webhook can still flip it to "paid" if the customer pays later via the same order_id).
5. **Dev mode fallback** (no env vars OR the Razorpay-backed route returns 4xx/5xx): falls back to `POST /api/v1/admin/billing/add-on` (Phase 9 instant purchase — no payment gateway) → immediately creates the AddOnPurchase + UsageAllowanceOverride + returns `newEffectiveLimit`.
6. **Verify step (dev mode)**: signature check is skipped — any non-empty `razorpay_signature` passes.
7. **Result**: the admin overview's `metrics[metric].limit` reflects the new effective limit immediately (plan base + override). The UsageMetricCard progress bar updates. The `activeOverrides` + `recentPurchases` arrays in the overview refresh.

### 5.5 `UsageLimitCheck` patterns (`src/lib/usage-service-v2.ts`)

| Function | Gate | Error code returned on limit hit |
|---|---|---|
| `countTeamSeats(tenantId)` | live count of `User` where `isActive=true` (excludes owner if plan doesn't count owner) | `team_seats_limit_reached` |
| `countConnectedChannels(tenantId)` | live count of `ConnectedChannel` where `status ∈ {connected, connecting}` | `connected_channels_limit_reached` |
| `getEffectiveLimit(tenantId, metric)` | `plan_limit + sum(active UsageAllowanceOverride where expiresAt IS NULL OR > now)` | (no error — returns the effective number) |
| `trackAiUsage(tenantId, count)` | increments `UsageRecord` for `metric="ai_usage"` in the current month | (no error — just increments) |
| `checkAiUsageLimit(tenantId)` | pre-check: `used >= effectiveLimit` → reject with 402 | `usage_limit_reached` |
| `checkTeamSeatsLimit(tenantId)` | pre-check before invite | `team_seats_limit_reached` |
| `checkConnectedChannelsLimit(tenantId)` | pre-check before connect | `connected_channels_limit_reached` |
| `checkBroadcastLimit(tenantId)` | pre-check before send | `broadcast_limit_reached` |
| `getAdminUsageOverview(tenantId)` | returns `AdminUsageOverview` with 4 metrics + activeOverrides + recentPurchases + warnings (≥80%) + hardLimits (≥100%) | (no error — returns the overview) |
| `purchaseAddOn(input)` | creates `AddOnPurchase` + `UsageAllowanceOverride` | returns `PurchaseAddOnResult` with `newEffectiveLimit` |
| `grantAllowance(...)` | creates a `UsageAllowanceOverride` without a purchase (manual grant / promotional) | (no error) |

The gate pattern is enforced at every emit point — `query/route.ts`, `ai-agent`, `internal-assistant`, `broadcast-service`, `proactive-ai` all call `trackAiUsage()` before / after the LLM call. The gate is a hard pre-check: if `used >= effectiveLimit`, the call is rejected with a clear `usage_limit_reached` error (never silent failure).

---

## 6. Integrations inventory

### 6.1 `/api/v1/integrations/` routes (14 total)

| # | Route | Method | Purpose |
|---|---|---|---|
| 1 | `/api/v1/integrations/connections` | GET | List all IntegrationConnection rows for the tenant + available providers from the registry |
| 2 | `/api/v1/integrations/connections` | POST | Create a new connection (owner-only) — `connection-service.createConnection` |
| 3 | `/api/v1/integrations/connections/[id]` | GET | Get a single connection with credentials (masked) + field mappings + recent sync jobs |
| 4 | `/api/v1/integrations/connections/[id]` | DELETE | Disconnect — sets status="not_connected", soft-deletes credentials |
| 5 | `/api/v1/integrations/connections/[id]/test` | POST | Test connection (calls `connector.testConnection`) |
| 6 | `/api/v1/integrations/connections/[id]/sync` | POST | Trigger a sync — creates an `IntegrationSyncJob` row |
| 7 | `/api/v1/integrations/connections/[id]/sync-jobs` | GET | List sync jobs for the connection |
| 8 | `/api/v1/integrations/connections/[id]/upload-batches` | GET | List upload batches (for spreadsheet connections) |
| 9 | `/api/v1/integrations/connections/[id]/field-mappings` | GET/POST | Get or save field mappings (canonical-to-source) |
| 10 | `/api/v1/integrations/spreadsheet/mapping` | GET/POST | Get or save the spreadsheet column → canonical field mapping |
| 11 | `/api/v1/integrations/spreadsheet/templates/[type]` | GET | Download a pre-headed `.xlsx` template (`type ∈ {ledger, party, budget, item}`) |
| 12 | `/api/v1/integrations/spreadsheet-upload` | POST | Multipart upload — parses `.xlsx/.xls/.csv` → returns `{batchId, parsed, errors}` |
| 13 | `/api/v1/integrations/oauth/callback` | GET | Generic OAuth callback handler |
| 14 | `/api/v1/integrations/google-sheets/connect` | GET | Returns the Google OAuth `authUrl` (503 if not configured) |
| 15 | `/api/v1/integrations/google-sheets/callback` | GET | Google OAuth callback — exchanges code for tokens, persists to `IntegrationCredential` (encrypted) |
| 16 | `/api/v1/integrations/webhook` | POST | Inbound webhook from a connected system (signature-verified per-connection) |

### 6.2 `integrations-tab.tsx` sections (2 905 LOC)

3 top-level sections (Phase 1):

1. **Provider Catalog** (top of page) — 5 provider cards in a grid:
   - **Tally** — "Coming Soon" badge, push+delta chips, "Create Placeholder" button.
   - **Zoho Books** — "Coming Soon", push+delta, "Create Placeholder".
   - **Vyapar** — "Coming Soon", push+delta, "Create Placeholder".
   - **Google Sheets** — "Available" badge (emerald), push only, "Connect" button (starts OAuth flow).
   - **Excel** — "Available" badge (emerald), read-only, "Connect" button (opens Create dialog).
2. **Connected Integrations List** — the tenant's existing `IntegrationConnection` rows with status pill (connected=emerald / error=red / not_connected=gray / agent_offline=amber / syncing=blue).
3. **Connection Detail Dialog** — 5 sub-tabs (Phase 2):
   - **Overview** — connection metadata, masked credentials, Apps Script snippet for google_sheets connections.
   - **Sync** — `IntegrationSyncJob` history with retry button.
   - **Mappings** — `IntegrationFieldMapping` editor (source field → canonical field + transform rule).
   - **Audit** — `IntegrationAuditLog` rows (immutable trail of every connect/disconnect/sync event).
   - **Uploads** — `IntegrationUploadBatch` rows (filename, row count, row errors, uploaded time).

Phase 2 additions:
- **Spreadsheet Upload section** — dropzone (`.xlsx/.xls/.csv`) + Browse button + parsed-header/5-row-sample preview + mapping wizard that maps each detected column to a canonical field (`Party` / `Ledger Entry` / `Invoice` / `Item`) with optional transform rule (`parse_date_ddmmyyyy`, `parse_number`, `trim`, etc.). Auto-loads any saved mapping for the chosen Excel connection.
- **Download Templates section** — 4 cards (Ledger / Party / Budget / Item), each starts a download of a pre-headed `.xlsx` template via `<a download>` link to `/api/v1/integrations/spreadsheet/templates/:type`.
- **Google Sheets OAuth flow** — the "Connect" button on the Google Sheets provider card calls `GET /api/v1/integrations/google-sheets/connect` to fetch the OAuth `authUrl`, opens it in a new tab, lets Google's callback create the connection + redirect back. A 503 (not configured) response shows the env-var configuration hint instead.
- **Apps Script snippet** — when a google_sheets connection is open in the detail dialog, the Overview tab shows an optional collapsible code block + Copy button so the owner can wire up near-real-time push from the Google Sheet to MindStack.

### 6.3 Third-party services

#### Razorpay

- **Webhook URL pattern:** `POST /api/v1/billing/razorpay/webhook` — signature verified via `X-Razorpay-Signature` header (HMAC-SHA256 of the raw body with `RAZORPAY_WEBHOOK_SECRET`). Also `POST /api/v1/admin/billing/add-on/verify` for add-on purchases (client-side verify) + `POST /api/v1/coaching/fees/razorpay-webhook` (vertical-specific for coaching fee installments).
- **Env vars:** `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_OAUTH_CLIENT_ID`, `RAZORPAY_OAUTH_SECRET`, `RAZORPAY_OAUTH_REDIRECT_URI`. DEV MODE = no env vars set (`RAZORPAY_DEV_MODE = !process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET`).
- **Config model fields:** `TenantPaymentConfig.{gateway, mode, keyIdEncrypted, keySecretEncrypted, webhookSecretEncrypted, accessTokenEncrypted, accessTokenExpiresAt, refreshTokenEncrypted, refreshTokenExpiresAt, publicToken, razorpayAccountId, oauthScope, authorizedAt, status}`.
- **Lib files:** `src/lib/razorpay-service.ts` (877 LOC — `createSubscription`, `verifyPayment`, `handleWebhook`, `createDepositOrder`, `captureDeposit`, `verifyHmacWebhookSignature`, `createCustomerOrderPayment`, `handleCustomerOrderPaymentCaptured`), `src/lib/razorpay-oauth.ts` (189 LOC — `getOAuthStartUrl`, `isOAuthEnabled`, `exchangeCodeForTokens`, `persistOAuthTokens`, `persistManualKeys`, `getTenantPaymentConfig`, `disconnectPaymentGateway`, `hasPaymentGateway`), `src/lib/add-on-billing-service.ts` (539 LOC — `createAddOnOrder`, `verifyAddOnPayment`, `handleAddOnWebhookEvent`, `listPendingAddOnPurchases`, `listAddOnPurchaseHistory`).
- **Frontend:** `src/components/dashboard/tabs/payment-gateway-settings.tsx` — manual key entry + OAuth start/disconnect + status display.

#### WhatsApp Business API (official Cloud API)

- **Webhook URL pattern:** `POST /api/v1/channels/whatsapp-business/webhook` (signature verified via `X-Hub-Signature-256` header with the app secret). Also `POST /api/v1/clinic/booking/whatsapp-webhook` (clinic booking flow) and `POST /api/v1/coaching/parent-portal/...` (coaching parent portal).
- **Env vars:** `WHATSAPP_BUSINESS_TOKEN` (system user token), `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ID` (Meta Business Manager ID), `WHATSAPP_APP_SECRET` (for webhook signature verification), `WHATSAPP_VERIFY_TOKEN` (for webhook setup verification).
- **Config model fields:** `ConnectedChannel.{wabaId, whatsappBusinessToken, businessId, phoneNumber, accountId, status, statusDetail, syncStatus, syncProgress, syncTotal, lastConnectedAt, lastHealthCheckAt, metadata}`.
- **Lib files:** `src/lib/whatsapp-business-service.ts` (504 LOC — `connectWhatsAppBusiness`, `sendBusinessMessage`, `sendBusinessTemplateMessage`, `listMessageTemplates`, `receiveWhatsAppBusinessMessage`, `upgradeFromQrToBusiness`, `verifyBusinessWebhook`, `listBusinessChannels`), `src/lib/whatsapp-service.ts` (1 301 LOC — `sendMessage`, `sendRichTemplateMessage`, `sendTemplateMessage`, `sendWhatsAppOutbound`, `sendImage/sendDocument/sendAudio/sendButtons/sendList/sendCarousel`, `sendRichResponse`, `advanceRecipientStatus`, `receiveMessage`, `transcribeAudio`), `src/lib/whatsapp-channel-adapter.ts`, `src/lib/whatsapp-commerce.ts` (291 LOC — Meta product catalog sync), `src/lib/whatsapp-flows.ts` (233 LOC — Flow checkout sessions), `src/lib/whatsapp-media.ts`, `src/lib/whatsapp-multimodal.ts`, `src/lib/whatsapp-templates.ts` (214 LOC — 5 pre-approved templates).
- **5 pre-approved templates** (`whatsapp-templates.ts`): `order_confirmation`, `payment_received`, `delivery_update`, `low_stock_alert`, `weekly_offer`. Plus 5 coaching templates in `src/lib/coaching-erp/whatsapp-flows.ts`: `coaching_fee_reminder`, `coaching_attendance_alert`, `coaching_result_published`, `coaching_otp_login`, `coaching_performance_insight`.

#### Instagram Graph API

- **Webhook URL pattern:** `POST /api/v1/channels/instagram/webhook` (signature verified via `X-Hub-Signature-256`). Also `POST /api/v1/clinic/booking/instagram-webhook`.
- **OAuth flow:** `GET /api/v1/channels/instagram/auth` (returns auth URL) → `GET /api/v1/channels/instagram/callback` (exchanges code for tokens, persists to `ConnectedChannel.accessToken` + `refreshToken` + `tokenExpiresAt`).
- **Env vars:** `INSTAGRAM_CLIENT_ID`, `INSTAGRAM_CLIENT_SECRET`, `INSTAGRAM_REDIRECT_URI`.
- **Config model fields:** `ConnectedChannel.{accountId, accountUsername, accessToken, tokenExpiresAt, refreshToken, status, statusDetail}`.
- **Lib files:** `src/lib/instagram-service.ts` (287 LOC — `getInstagramConfig`, `getInstagramAuthUrl`, `handleInstagramCallback`, `refreshInstagramToken`, `receiveInstagramDM`, `verifyInstagramWebhook`).

#### Firebase (Auth + FCM)

- **Routes:** `POST /api/v1/auth/firebase` (verify ID token + find-or-create User), `POST /api/v1/auth/firebase/refresh` (silent re-auth via Firebase refresh token), `POST /api/v1/auth/firebase/complete-profile` (Phase 11 2-step auth — Step 2 business profile form).
- **Env vars:** `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `FCM_VAPID_PRIVATE_KEY`.
- **Config model fields:** `User.firebaseUid` (unique, nullable), `PushSubscription.{endpoint, p256dh, auth}` (FCM web push), `AssetConsumerPushSubscription.{endpoint, platform, appVersion, isActive}` (ASSET consumer mobile push).
- **Lib files:** `src/lib/firebase-admin.ts` (213 LOC — `getFirebaseAdmin`, `getFCMMessaging`, `isFirebaseAdminAvailable`, `getFirebaseAdminError`), `src/lib/firebase-auth-service.ts` (392 LOC — `verifyFirebaseIdToken`, `findOrCreateUserFromFirebase`, `completeBusinessProfile`, `signInWithFirebase`, `DEFAULT_SCHEDULED_JOBS`), `src/lib/firebase-client.ts` (247 LOC — frontend SDK init), `src/lib/push-service.ts` (246 LOC — `sendPushNotification`, `subscribeToPush`, `logNotification`, `getRecentNotifications`, `markAllNotificationsRead`, `getUnreadNotificationCount`).
- **Service worker:** `public/firebase-messaging-sw.js` (handles incoming push notifications on the client).

#### Google Maps

- **Env vars:** `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`.
- **Lib files:** `src/lib/geo-helper.ts` (geocoding + distance calculation — used by ASSET storefront "near me" + Porter delivery quote + kirana delivery zone).
- **Routes:** no dedicated routes — used internally by ASSET storefront pages + Porter quote endpoint.

#### Porter (delivery)

- **Routes (11, `/api/v1/delivery/`):** `quote`, `create`, `track`, `cancel`, `list`, `active`, `timeline`, `simulate-advance`, `config`, `auto-create`, `webhook`.
- **Env vars:** `PORTER_API_KEY`, `PORTER_API_BASE_URL` (DEV MODE = no API key → simulated quotes + tracking).
- **Lib files:** `src/lib/porter-service.ts` (701 LOC — `getQuote`, `createOrder`, `trackOrder`, `cancelOrder`, `verifyWebhookSignature`, `getSimulatedPosition`, `serializeSimulationState`, `forceAdvanceSimulation`, `listSimulatedOrders`).
- **Webhook URL:** `POST /api/v1/delivery/webhook` (signature verified).
- **Vertical-specific routes:** `/api/v1/pharmacy/delivery/[id]/{cancel, track, dispatch}` (pharmacy home delivery).

#### ONDC

- **Routes:** `POST /api/v1/electronics/online-orders/pull-ondc` (pull ONDC orders into the electronics vertical).
- **Lib files:** `src/lib/kirana-ondc.ts` (kirana-side ONDC integration).
- **Env vars:** (provider-specific — configured per tenant via `IntegrationConnection.config`).

#### IRP (e-invoice / e-way bill)

- **Routes:** `POST /api/v1/electronics/sales/[id]/e-invoice` (generate IRN + QR for B2B ≥ ₹50 000), `POST /api/v1/electronics/sales/[id]/e-way-bill` (generate e-way bill).
- **Lib files:** `src/lib/invoice-engine.ts` + `src/lib/invoice-pdf.ts` (UniversalInvoice e-invoice data embedded as `eInvoiceData` JSON on the invoice row).
- **Env vars:** (IRP portal credentials — configured per tenant via `Tenant.{gstin, pan, legalName}` + GST portal auth).

#### ABHA (Ayushman Bharat)

- **Routes (4, under `/api/v1/pharmacy/abha/`):** `scan-qr` (scan patient's ABHA QR), `link` (link ABHA to a Contact), `[abhaNumber]/dispense` (record dispensation against the ABHA), `[abhaNumber]/records` (fetch the patient's longitudinal health record from ABDM).
- **Lib files:** `src/lib/pharmacy-erp/abdm-service.ts` (ABDM — Ayushman Bharat Digital Mission — gateway client), `src/lib/pharmacy-erp/fhir-service.ts` (FHIR R4 resource mapping for clinical data exchange).
- **Config model:** `MedAbhaLink` (links a patient's ABHA number to their `Contact` + `MedPrescription` rows).

#### POS connectors (Tally / Vyapar / Petpooja / Marg / Zoho / UrbanPiper / CSV)

- **Lib files:** `src/lib/pos-connectors.ts` (the unified connector interface), `src/lib/connector-service.ts` (Phase 8 — generic ConnectorType union + switch pattern), `src/lib/integrations/connector-interface.ts` (Phase 2 — typed `IntegrationConnector` interface).
- **7 POS types** (`src/lib/plans.ts:POS_TYPES, lines 251-259`):
  - **Tally ERP / TallyPrime** — Tally ODBC + XML API (desktop agent), 15-min sync, retail/wholesale/distribution.
  - **Vyapar** — REST API + OAuth 2.0, 5-min sync, retail/mobile shops.
  - **Petpooja** — REST API + webhooks, real-time, restaurants/cloud kitchens.
  - **Marg ERP** — Marg API + CSV export, 30-min sync, pharmacy/FMCG.
  - **Zoho Inventory** — Zoho REST API + OAuth, 5-min sync, SMBs/e-commerce.
  - **UrbanPiper** — UrbanPiper API + webhooks, real-time, multi-outlet restaurants.
  - **Excel / CSV (Universal)** — File watcher + parser, on file change, all segments.
- **Per-vertical POS routes:** `/api/v1/restaurant/pos/`, `/api/v1/restaurant/aggregator/webhook/[platform]/` (Petpooja/Swiggy/Zomato), `/api/v1/pos/` (8 generic routes).
- **Config model fields:** `PosConnection.{provider, displayName, status, config, syncFrequencyMinutes, lastSyncedAt, lastSyncError, isSyncing}` + `PosSyncLog` (one row per sync attempt).

#### GS1 India (barcode lookup)

- **Lib files:** `src/lib/gs1-india-client.ts` (94 LOC — `lookupByEan`, `lookupByName`, `isGS1Configured`).
- **Routes:** used internally by `/api/v1/kirana/barcode/lookup` + `/api/v1/kirana/products/[id]/resolve-image`.
- **Env vars:** `GS1_API_KEY`, `GS1_API_BASE_URL`.

---

## 7. Notifications + Automation inventory

### 7.1 `Notification` model + `NotificationPreference` model

**`NotificationLog`** (lines 8304-8321):
```
id        String   @id @default(cuid())
tenantId  String
type      String   // order_placed | payment_received | low_stock | image_resolved | info
title     String
body      String
imageUrl  String?
url       String?
isRead    Boolean  @default(false)
createdAt DateTime @default(now())
tenant    Tenant   @relation(...)
@@index([tenantId])
@@index([isRead])
@@index([createdAt])
@@index([type])
```

**`NotificationPreference`** (lines 8353-8367):
```
id        String   @id @default(cuid())
tenantId  String
type      String   // order_placed | payment_received | low_stock | weekly_offer
push      Boolean  @default(true)
whatsapp  Boolean  @default(true)
inApp     Boolean  @default(true)
createdAt DateTime @default(now())
updatedAt DateTime @updatedAt
tenant    Tenant   @relation(...)
@@unique([tenantId, type])
@@index([tenantId])
```

**`PushSubscription`** (lines 8288-8301):
```
id        String   @id @default(cuid())
tenantId  String
userId    String
endpoint  String
p256dh    String
auth      String
createdAt DateTime @default(now())
tenant    Tenant   @relation(...)
@@index([tenantId])
@@index([userId])
```

### 7.2 `push-service.ts` exports + functions (246 LOC)

| Export | Type | Purpose |
|---|---|---|
| `isPushEnabled()` | function | Returns true iff `NEXT_PUBLIC_VAPID_PUBLIC_KEY` + `FCM_VAPID_PRIVATE_KEY` are set |
| `getVapidPublicKey()` | function | Returns the VAPID public key (for the frontend PushManager.subscribe call) |
| `subscribeToPush(...)` | function | Stores a `PushSubscription` row |
| `PushNotificationInput` | interface | `{tenantId, userId, title, body, imageUrl?, url?, type?}` |
| `PushNotificationResult` | interface | `{success: boolean, sent: number, failed: number, error?: string}` |
| `sendPushNotification(input)` | async function | Queries all `PushSubscription` for the tenant, sends via FCM HTTP v1 API (or logs in dev mode) |
| `logNotification(...)` | async function | Writes a `NotificationLog` row (the in-app notification center history) |
| `getRecentNotifications(tenantId, limit?)` | async function | Returns recent `NotificationLog` rows (for the bell-icon dropdown) |
| `markAllNotificationsRead(tenantId)` | async function | Sets `isRead = true` on all unread rows for the tenant |
| `getUnreadNotificationCount(tenantId)` | async function | Returns the count of unread `NotificationLog` rows (for the badge) |

### 7.3 `/api/v1/automation/` routes + `automation-tab.tsx` sections

**6 automation routes:**

| # | Route | Method | Purpose |
|---|---|---|---|
| 1 | `/api/v1/automation/rules` | GET | List all `AutomationRule` rows for the tenant |
| 2 | `/api/v1/automation/rules` | POST | Create a new rule (owner-only) |
| 3 | `/api/v1/automation/rules/[id]` | GET/PATCH/DELETE | CRUD on a single rule |
| 4 | `/api/v1/automation/rules/[id]/toggle` | POST | Enable/disable a rule (no full PATCH) |
| 5 | `/api/v1/automation/rules/[id]/log` | GET | List `AutomationRuleExecution` rows for a single rule |
| 6 | `/api/v1/automation/log` | GET | List all `AutomationRuleExecution` rows for the tenant (filterable by date range + success/failure) |
| 7 | `/api/v1/automation/assistant` | POST | Rule-building assistant — owner types in plain English, the LLM (`rule-assistant-service.buildRuleFromText`) returns a structured rule (or `needsMoreInfo` follow-up question) |

**`automation-tab.tsx` sections (1 923 LOC, 2 sub-tabs):**

- **Sub-tab "rules" (RulesList, line 393):** Card grid of all `AutomationRule` rows for the tenant. Each card (RuleCard, line 607) shows family icon, name, plain-English summary (`generateRuleSummary`), status toggle, execution count + last-fired timestamp, edit/delete/view-log actions. Includes a Rule Builder Dialog (line 712, manual form) + a Rule-Building Assistant Dialog (line 1 537, conversational). The builder has 4 dynamic editors: `TriggerConfigEditor` (line 1 074), `ConditionEditor` (line 1 176), `ActionEditor` (line 1 359), plus priority + family chips.
- **Sub-tab "log" (FullExecutionLog, line 1 742):** Filterable table of `AutomationRuleExecution` rows (per-rule or all-rules). Columns: timestamp, rule name, trigger type, action type, success/failure, error message. Filterable by date range + success/failure.

### 7.4 Proactive AI triggers (per vertical) — from `src/lib/industry-proactive.ts`

| Vertical | dailyActions | weeklyActions | broadcastTemplates | recommendationPatterns |
|---|---|---|---|---|
| **restaurant** | `restaurant.daily_special` (broadcast, tier 2), `restaurant.check_sold_out` (internal, tier 1), `restaurant.reservation_reminder` (reminder, tier 0) | `restaurant.weekly_summary` (insight, tier 1) | `restaurant.daily_special`, `restaurant.festival`, `restaurant.birthday` (3) | `restaurant.dow_dish_affinity`, `restaurant.complementary_dish` (2) |
| **medical_store** | `medical.refill_due_5d` (reminder, tier 0), `medical.expiring_drugs` (internal, tier 1), `medical.chronic_followup` (reminder, tier 0) | `medical.weekly_summary` (insight, tier 1) | `medical.refill`, `medical.flu_season` (2) | `medical.chronic_refill` (1) |
| **electronics** | `electronics.warranty_30d` (followup, tier 2), `electronics.annual_service` (reminder, tier 0) | `electronics.weekly_summary` (insight, tier 1) | `electronics.warranty_extension`, `electronics.new_arrival` (2) | `electronics.accessory_pairing` (1) |
| **salon** | `salon.appointment_24h` (reminder, tier 0), `salon.quarterly_visit` (reminder, tier 0) | `salon.weekly_summary` (insight, tier 1) | `salon.bridal_package`, `salon.festival_offer` (2) | `salon.complementary_service` (1) |
| **real_estate** | `real_estate.hot_leads` (followup, tier 2), `real_estate.site_visit_24h` (reminder, tier 0) | `real_estate.weekly_pipeline` (insight, tier 1) | `real_estate.new_project`, `real_estate.price_drop` (2) | `real_estate.budget_match` (1) |
| **auto_service** | `auto.service_due_7d` (reminder, tier 0), `auto.insurance_30d` (reminder, tier 0) | `auto.weekly_summary` (insight, tier 1) | `auto.monsoon_checkup`, `auto.amc_offer` (2) | `auto.service_history` (1) |
| **travel** | `travel.document_reminder` (reminder, tier 0), `travel.passport_expiry` (reminder, tier 0) | `travel.weekly_summary` (insight, tier 1) | `travel.seasonal_package`, `travel.early_bird` (2) | `travel.repeat_destinations` (1) |
| **retail** | `retail.top10_recommendations` (recommendation, tier 2), `retail.birthday_wisher` (reminder, tier 0) | `retail.weekly_summary` (insight, tier 1) | `retail.monthly_staples`, `retail.loyalty_tier_upgrade` (2) | `retail.purchase_gap` (1) |
| **agency** | `agency.client_renewal_30d` (followup, tier 2), `agency.client_health_check` (internal, tier 1) | `agency.weekly_client_health_report` (insight, tier 1) | `agency.feature_announcement` (1) | `agency.upgrade_path` (1) |
| **coaching** | `coaching.fee_reminder` (reminder, tier 1), `coaching.attendance_alert` (internal, tier 1), `coaching.publish_attempt_results` (internal, tier 1) | `coaching.weekly_batch_summary` (insight, tier 1), `coaching.weekly_parent_narrative` (communication, tier 1) | `coaching.batch_announcement` (1) | `coaching.fee_followup` (1) |
| **msme** | `msme.stock_check` (reorder, tier 0), `msme.work_order_check` (internal, tier 1) | `msme.weekly_production_summary` (insight, tier 1) | `msme.new_product_announcement` (1) | `msme.vendor_negotiation` (1) |
| **other** | (falls back to retail) | (falls back to retail) | (falls back to retail) | (falls back to retail) |

**Totals:** 22 daily actions + 11 weekly actions + 19 broadcast templates + 11 recommendation patterns across 11 verticals. All daily actions are idempotent within a 24h window (dedup by a stable key in tags/metadata). All runners create real `Broadcast` / `ReminderDispatch` / `AiActionProposal` / `InsightReport` rows so the owner sees concrete output in the dashboard.

### 7.5 Campaign + broadcast routes

**5 campaign routes:**

| # | Route | Method | Purpose |
|---|---|---|---|
| 1 | `/api/v1/campaigns` | GET/POST | List / create a `CampaignSequence` (multi-step WhatsApp campaign) |
| 2 | `/api/v1/campaigns/[id]` | GET/PATCH/DELETE | CRUD on a single campaign |
| 3 | `/api/v1/campaigns/[id]/enroll` | POST | Enroll a customer in the campaign (`CampaignEnrollment` row) |
| 4 | `/api/v1/campaigns/[id]/cancel` | POST | Cancel a campaign (marks all active enrollments as `cancelled`) |
| 5 | `/api/v1/campaigns/process` | POST | Manual trigger of `processCampaignSteps` (the scheduler also runs this every 5 min) |

**9 broadcast routes:**

| # | Route | Method | Purpose |
|---|---|---|---|
| 1 | `/api/v1/broadcasts` | GET/POST | List / create a `Broadcast` row (v1 — basic) |
| 2 | `/api/v1/broadcasts/[id]` | GET/PATCH/DELETE | CRUD on a single broadcast |
| 3 | `/api/v1/broadcasts/templates` | GET/POST | CRUD on `BroadcastTemplate` rows |
| 4 | `/api/v1/broadcasts/recipient-lists` | GET/POST | CRUD on `RecipientList` rows (saved audience selections) |
| 5 | `/api/v1/broadcasts/v2` | GET/POST | Phase 7 v2 — adds scheduling, recurring, personalization, opt-out prompt, channel selector, stop/retry/duplicate |
| 6 | `/api/v1/broadcasts/v2/[id]` | GET/PATCH/DELETE | v2 CRUD |
| 7 | `/api/v1/broadcasts/v2/[id]/retry-failed` | POST | Retry only the failed recipients of a broadcast |
| 8 | `/api/v1/broadcasts/v2/[id]/duplicate` | POST | Clone a broadcast (for re-sending) |
| 9 | `/api/v1/broadcasts/v2/[id]/stop` | POST | Stop a broadcast mid-send (sets `isStopped=true`, `stoppedAt=now()`) |

**Vertical-specific broadcast routes:** `/api/v1/electronics/bulk-whatsapp/{segment, send, history}` + `/api/v1/electronics/bulk-wa-broadcasts/[id]/{stats, process-responses, execute, cancel}` (electronics bulk WhatsApp) + `/api/v1/electronics/festival-broadcasts/{target-segment, upcoming-festivals, [id]/execute}` (electronics festival broadcasts) + `/api/v1/coaching/parent-portal/broadcasts` (coaching parent broadcasts) + `/api/v1/salon/notifications` (salon notifications).

**Safe-send routes (3):** `/api/v1/safe-send/health` (list all channel health states), `/api/v1/safe-send/health/[channelId]` (single channel health), `/api/v1/safe-send/check` (pre-send check — verifies the channel is not restricted, the daily cap isn't exceeded, the number isn't "new" with too many new contacts, etc.).

---

## 8. Summary table — counts by category

| Category | Prisma models | API routes (route.ts) | Dashboard tabs | Lib files | Test files |
|---|---:|---:|---:|---:|---:|
| **Verticals (12)** | | | | | |
| restaurant | 20 (Rest*) | 89 | 1 (`restaurant-tab.tsx`) | 23 (`restaurant-erp/`) | 0 dedicated |
| medical_store (pharmacy + clinic + small_hospital) | 21 (Med*) + 11 (Clinic*) = 32 | 53 (pharmacy) + 39 (clinic) + 8 (medical) = 100 | 1 (`medical-tab.tsx`) | 19 (`pharmacy-erp/`) + 9 (`clinic/`) = 28 | 2 (`phase1-pharmacy-erp`, `phase2-pharmacy-growth`) |
| retail / kirana | 17 (mixed) | 76 (kirana) + 3 (retail) = 79 | 3 (`kirana-tab.tsx`, `retail-tab.tsx`, `kirana-checkout-view.tsx`) | 38 (`kirana-*.ts`) | 0 dedicated |
| salon | 30 (Salon*) | 48 | 1 (`salon-tab.tsx`) | 8 (`salon-*.ts`) | 0 dedicated |
| real_estate | 43 (Crm*) | 69 | 12 (`real-estate-*-tab.tsx` + `real-estate-shared.tsx`) | 7 (`real-estate-*.ts`) | 0 dedicated |
| electronics | 45 (Elec*) | 237 | 1 (`electronics-tab.tsx`) | 37 (`elec-erp/`) | 3 (`phase1/2/3-elec-*`) |
| auto_service | 13 (Auto*) | 72 | 1 (`auto-tab.tsx`) | 7 (`auto-erp/`) | 2 (`auto-service-erp*`) |
| travel | 3 (Travel*) | 7 | 1 (`travel-tab.tsx`) | 0 dedicated | 0 dedicated |
| agency | 1 (AgencyClient) | 3 | 1 (`agency-tab.tsx`) | 0 dedicated | 0 dedicated |
| msme | 41 (Msme*) | 158 | 1 (`msme-tab.tsx`) | 36 (`msme-erp/`) | 3 (`phase1/2/3-msme-*`) |
| coaching | 4 (Coaching*) + 36 (Coach*) = 40 | 117 | 1 (`coaching-tab.tsx`) + 12 sub-tabs (`coach-*-tab.tsx`) = 13 | 37 (`coaching-erp/`) | 17 (`coaching-*.test.ts`) |
| other (catch-all) | 0 dedicated | 0 dedicated | 0 dedicated | 2 (`industry-capture.ts`, `industry-prompts.ts`) | 0 |
| **Verticals subtotal** | **299** | **1 003** | **35** | **223** | **27** |
| **Core platform layers (14)** | | | | | |
| AI Chatbot (RAG) | 12 | 21 (`/chatbots`, `/query`, `/rag`, `/documents`, `/kb`) | 3 (`chatbot-config`, `embed-share`, `knowledge-base`) | 22 | 2 |
| AI Copilot | 12 | 13 (`/ai-copilot`, `/copilot`) | 1 (`ai-copilot-tab.tsx`) | 14 (`copilot/` + `ai-copilot-service.ts` + `tool-registry.ts`) | 9 |
| AI Employees (R1-R7) | 10 | 14 (`/ai-employee`, `/ops/ai-employee`) | 1 (`ai-employee-tab.tsx`) | 16 (`ai-employee/` + `ai-employee-*.ts`) | 9 |
| ASSET (consumer + promotions) | 19 | 42 (`/asset`) | 2 (`asset-tab.tsx`, `asset-promote-view.tsx`) | 11 | 3 (`phase1-asset-consumer`, `phase-b-asset-consumer-ai`, `phase3-paid-promo`) |
| Knowledge Base | 6 | 11 (`/documents`, `/kb`, `/folders`, `/labels`) | (in `knowledge-base-tab.tsx` — already counted under AI Chatbot) | 10 | 2 |
| Conversations / Inbox | 14 | 38 (`/inbox`, `/conversations`, `/channels`) | 3 (`inbox-tab.tsx`, `conversations-tab.tsx`, `channels-tab.tsx`) | 14 | 0 dedicated |
| Team Collaboration | 6 | 12 (`/team`, `/admin/team`) | 1 (`team-tab.tsx`) | 2 (`team-service.ts`, `round-robin.ts`) | 0 dedicated |
| Billing / Subscription | 10 | 25 (`/billing`, `/admin/billing`, `/admin/subscription`) | 1 (`billing-tab.tsx` + `billing-settings-tab.tsx` + `payment-gateway-settings.tsx`) | 7 | 0 dedicated |
| Notifications (FCM + email + in-app) | 4 | 7 (`/push`, `/notifications`, `/notification-preferences`) | 1 (`notification-center.tsx`) | 6 | 0 dedicated |
| Automation (proactive + campaigns + broadcasts) | 21 | 31 (`/automation`, `/campaigns`, `/broadcasts`, `/segments`, `/reminders`, `/proactive`, `/opt-outs`, `/safe-send`) | 3 (`automation-tab.tsx`, `broadcasts-tab.tsx`, `campaigns-tab.tsx`) + 2 consolidated (`marketing-tab.tsx`, `ai-center-tab.tsx`) = 5 | 13 | 1 (`phase-c-proactive-ai`) |
| Integrations | 12 (+ 5 canonical = 17) | 14 (`/integrations`) + 21 (`/dev`) = 35 | 1 (`integrations-tab.tsx`) | 13 (`integrations/`) + 5 (`connector-service`, `webhook-service`, `api-key-service`, `porter-service`, `gs1-india-client`) = 18 | 0 dedicated |
| Analytics | 3 | 5 (`/analytics`, `/insights`, `/recommendations`, `/admin/analytics`) | 1 (`analytics-tab.tsx`) | 7 | 0 dedicated |
| GST / Invoicing | 5 | 10 (`/invoices`, `/gst-config`, `/gst-report`, `/kirana/gst-report`, `/salon/gst-report`, `/electronics/sales/[id]/{e-invoice, e-way-bill}`) | (inlined in vertical tabs) | 3 (`gst-config.ts`, `invoice-engine.ts`, `invoice-pdf.ts`) | 0 dedicated |
| Admin Console (existing 17 routes + 3 289-line tab) | 11 admin-relevant (TeamInvite, FeatureFlag, TenantPaymentConfig, AnalyticsEvent, AiActionProposal, AiActionLog, CopilotLearningPair, CopilotTenantBudget, CopilotTenantSkillMemory, TenantToolOverride, CopilotCapabilityEdge) + 5 (AddOnPurchase, UsageAllowanceOverride, CustomerDataRequest, Subscription, Tenant) = 16 | 17 (`/admin/*`) | 1 (`admin-tab.tsx`, 3 289 LOC) | 6 (`admin-service`, `usage-service-v2`, `team-service`, `add-on-billing-service`, `retention-service`, `trial-service`) | 0 dedicated |
| **Core layers subtotal** | **147** | **270** | **24** | **149** | **26** |
| **Cross-cutting** (null-vertical Copilot tools, Tenant, Session, OnboardingProgress, Chatbot, InventoryItem, PosConnection, PosSyncLog, AuditLog, Expense, ExpenseCategory, BankAccount, CashbankTransaction, Bill, ChartOfAccounts, JournalEntry, FinancialPeriod, PurchaseReturn, QualityInspection, PurchaseOrder, GoodsReceivedNote, DeliveryOrder, Promotion, ScheduledJob, AgentAction, OwnerCommand, DailyChecklistItem, StaffSchedule, RevenueTarget, AiEmployeeRoleConfig, ContentDraft, UsageRecord, AIPersonaOverride, OwnerDirective, FlowSession, WebhookEndpoint, WebhookDelivery, ApiKey, ExternalConnector, AICopilotSession, AICopilotMessage, AssetConsumerAiSession/Message/ToolCall, AutoServicePackage/Booking/Technician/SparePart/Reminder/Estimate/Bay/LoyaltyCard, ElecSerial/WarrantyCard/etc) | 1652 (Copilot tools total, 752 null-vertical) | (counted in layers above) | (counted above) | (counted above) | (counted above) |
| **GRAND TOTAL** | **411 Prisma models** | **1 304 route.ts files** (63 874 LOC) | **72 dashboard tab components** (incl. sub-tabs) | **190 src/lib/*.ts files** | **55 test files** |

### 8.1 AI Employee role × vertical matrix (which roles cover which verticals)

| Vertical | R1 Receptionist | R2 Salesperson | R3 Customer Service | R4 Inventory Mgr | R5 Marketer | R6 Back-Office | R7 Personal Asst |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| restaurant | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| medical_store | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| retail | ✓ | ✓ | ✗ | ✓ | ✓ | ✓ | ✓ |
| salon | ✓ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ |
| real_estate | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| electronics | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| auto_service | ✓ | ✗ | ✓ | ✓ | ✗ | ✓ | ✓ |
| travel | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| agency | ✓ | ✓ | ✓ | ✗ | ✓ | ✓ | ✓ |
| msme | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| coaching | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| **Roles count** | **10** | **9** | **10** | **10** | **10** | **11** | **11** |

### 8.2 Copilot tool counts per vertical (live DB query)

Queried live via `bun -e "db.copilotTool.groupBy({ by: ['vertical'], _count: true, orderBy: { _count: { vertical: 'desc' } } })"`:

| Vertical | Tool count |
|---|---:|
| electronics | 265 |
| medical_store | 135 |
| restaurant | 123 |
| real_estate | 114 |
| auto_service | 100 |
| salon | 84 |
| coaching (lowercase) | 19 |
| Coaching (capitalized — data inconsistency) | 18 |
| travel | 17 |
| msme | 9 |
| agency | 8 |
| retail | 8 |
| null (cross-vertical) | 752 |
| **TOTAL** | **1 652** |

Note: the `Coaching` vs `coaching` capitalisation split is a data inconsistency — Phase 3's seed script used "Coaching" (capitalised) while Phase 1/2/4 + the AI Employee configs use "coaching" (lowercase). The `getIndustryProactiveConfig` function lowercases keys before lookup so both work, but the admin UI should normalise this.

### 8.3 Existing audit log coverage summary

| Audit log | What it captures | Granularity | Used by |
|---|---|---|---|
| `AnalyticsEvent` | All tenant events (query/sync/whatsapp/escalation/document/session/industry-actions) | Per-event | Analytics dashboard + admin overview |
| `AiActionProposal` | AI Employee proposal lifecycle (pending → approved → executed) | Per-proposal | Approvals queue + AI Center + per-action ROI |
| `AiActionLog` | Every concrete AI Employee execution (decoupled from proposals) | Per-execution | AI Employee tab activity feed |
| `AgentAction` | Every Copilot tool execution (per round) | Per-tool-call | Copilot telemetry + evals |
| `CopilotAgentTurn` | Per-session Copilot turn (unbypassable) | Per-turn | Copilot audit + LLM judge |
| `CopilotPendingApproval` | Destructive action approval flow | Per-approval | Approvals queue |
| `CopilotLearningPair` | Self-learning (thumbs-down + correction) | Per-correction | Self-learning service |
| `IntegrationAuditLog` | Integration connection/sync events | Per-event | Integrations tab Audit sub-tab |
| `ChannelEvent` | Channel lifecycle | Per-event | Channels tab |
| `WebhookDelivery` | Webhook endpoint delivery attempts | Per-attempt | Developer tab |
| `CrmAuditLog` | Real-estate-vertical audit | Per-event | Real-estate-vertical CRM audit tab |
| `TicketEvent` | Ticket lifecycle | Per-event | Tickets tab |
| `AutomationRuleExecution` | Every automation rule fire | Per-fire | Automation tab Execution Log |

---

## 9. Open gaps + next-action candidates for the Admin Panel PRD

Based on the inventory above, the existing admin infra (Phase 9 + Phase 11) covers:
- ✅ Plans & usage metering (4 metrics, live counts, add-on purchases, Razorpay-backed)
- ✅ Analytics (5 sections, CSV export, verifiable source lines)
- ✅ Team controls (invite / accept / availability / instant revoke / scope editor)
- ✅ Customer data requests (DPDP Act 2023 right-to-access / right-to-be-forgotten)
- ✅ Retention sweep (manual trigger + weekly scheduler)
- ✅ Asset promotion review queue (approve/reject with wallet refund)
- ✅ Trial state + subscription ladder display

**Gaps the Admin Panel PRD should address:**
- ❌ No admin UI for `CopilotTool` registry (1 652 rows) — list / filter / enable-disable / RBAC / capability edges. Currently only `TenantToolOverride` exists at the tenant level.
- ❌ No admin UI for `CopilotTenantBudget` (per-tenant token cap + fail-closed verticals).
- ❌ No admin UI for `CopilotLearningPair` (self-learning audit trail) — only exists in the database.
- ❌ No admin UI for `CopilotTenantSkillMemory` (per-tenant durable facts) — only the AI sees it.
- ❌ No admin UI for `FeatureFlag` (per-tenant feature flags) — only `feature-flag-service.ts` reads/writes them.
- ❌ No admin UI for `TenantPaymentConfig` (per-tenant Razorpay OAuth state) — only `payment-gateway-settings.tsx` shows it (not under the admin tab).
- ❌ No admin UI for `AiActionProposal` / `AiActionLog` (AI Employee action audit) — these are surfaced in the AI Center tab + approvals tab, but no consolidated admin view across all roles + all proposals + all executions.
- ❌ No admin UI for `IntegrationAuditLog` / `IntegrationSyncJob` / `IntegrationSyncAlert` — these are surfaced in the Integrations tab, but no consolidated admin view across all connections.
- ❌ No admin UI for `WebhookDelivery` (webhook delivery attempts + retry) — these are surfaced in the Developer tab.
- ❌ No admin UI for `AnalyticsEvent` (raw event stream) — only aggregated via `getAdminAnalytics`.
- ❌ No admin UI for the `Broadcast` lifecycle (cross-channel status / failure analysis / opt-out rate) — only the Marketing tab shows tenant-side broadcasts.
- ❌ No admin UI for the `AutomationRule` firing summary across all rules — only the Automation tab shows per-rule execution.
- ❌ No admin UI for `Tenant.status` (active / suspended / cancelled) — there's no way to suspend a tenant from the admin console (the field exists but no route writes it).
- ❌ No admin UI for `Tenant.assetPromoTrusted` / `Tenant.assetPromoSuspended` (the trusted-lane + suspension flags are set by `refreshTenantTrustedStatus` automatically but can't be manually overridden).
- ❌ No admin UI for the `AiEmployeeRoleConfig` (per-tenant per-role autonomy tier + monthly fee overrides) — only the AI Employee tab shows the active/inactive toggle.
- ❌ No admin UI for the `ScheduledJob` table (per-tenant cron jobs) — only the scheduler reads them.
- ❌ No admin UI for `OwnerDirective` (per-tenant NL hard limits like "Never send WhatsApp after 9 PM") — only the Copilot + AI Employee loops read them.
- ❌ No admin UI for `AIPersonaOverride` (per-tenant NL persona tweaks) — only the Copilot loop reads them.
- ❌ No admin UI for the `UniversalInvoice` polymorphic system (kind, e-invoice status, place-of-supply, sequential FY numbering) — only the vertical tabs surface invoices.
- ❌ No admin UI for `CustomerDataRequest` history (only `pending` is shown — no view of fulfilled/rejected archive).
- ❌ No admin UI for `AddOnPurchase` history beyond the recent 20 (the overview only shows recent purchases, no full history with filters).
- ❌ No admin UI for `UsageAllowanceOverride` manual grants (only the purchase flow creates them — no way for an operator to grant promotional allowance).
- ❌ No admin UI for `Session` list (active sessions per teammate) — only the admin-team route computes `hasOpenSession` but doesn't expose the session list for revocation UI.
- ❌ No admin UI for `ApiKey` (developer API keys — only the Developer tab manages them, not the Admin tab).
- ❌ No admin UI for `ExternalConnector` (Phase 8 connectors — only the Integrations tab manages them).

These gaps are the input list for the Admin Panel PRD's "what new admin sub-tabs to build" section.

---

**End of inventory.** 411 Prisma models, 1 304 route.ts files (63 874 LOC), 72 dashboard tab components, 190 src/lib files, 55 test files, 1 652 Copilot tools (752 cross-vertical + 900 vertical-specific), 7 AI Employee configs (R1-R7), 11 industry proactive configs, 5 base plans + 4 AI tiers + 4 usage add-ons + 3 bundles, 17 existing admin routes, 1 admin-tab.tsx (3 289 LOC, 4 sub-tabs, 35 sub-components, 11 API calls), 11 admin-relevant Prisma models with full field lists documented, 13 audit-log patterns catalogued.
