# ELECTRONICS-ERP-PRD-2026 (v1 — After-Sales Hub + Serial + AMC + AI)

> **Product Requirements Document for the MindStack AI Electronics / Appliance Dealer vertical.**
> **Status:** Draft v1 — supersedes the 2026-08-22 "After-Sales Hub" one-pager in worklog line 1556.
> **Scope:** Turn the existing PARTIAL electronics slot (3 Prisma models — `ElecProduct` / `ElecSale` / `ElecServiceRequest`, 8 API routes, 0 lib files, 1,828-line `electronics-tab.tsx`) into a **deep, industry-grade Electronics / Appliance Retail ERP** — covering serial/IMEI tracking, multi-brand specs catalog, warranty management (standard + extended + AMC), service request workflow, technician management, installation scheduling, exchange/buyback, EMI financing, GST/HSN billing, reports, AI warranty OCR, warranty lookup, service auto-routing, product comparison, exchange valuation, extended-warranty nudges, e-waste EPR tracking, energy-efficiency scoring, voice billing, e-commerce catalog listing, brand service-center API integration.
> **Reuse:** All existing kirana stack (UniversalInvoice, UniversalInvoiceItem, UniversalInvoiceTax, UniversalPayment, StockMovement, Supplier, Bill, Expense, BankAccount, JournalEntry, ChartOfAccounts, FinancialPeriod, PurchaseOrder, GoodsReceivedNote, PurchaseReturn, CustomerLedgerEntry, Contact, PosConnection, AssetPromotion, AssetListing) + kirana lib files (kirana-gst, kirana-accounting, kirana-bank, kirana-supplier, kirana-bills, kirana-reports, kirana-purchase-orders, kirana-purchase-returns, kirana-customer-ledger, kirana-festivals, kirana-demand-forecast, kirana-bill-vision, kirana-audit-log, kirana-voice-input, kirana-invoice, kirana-inventory, kirana-barcode, kirana-promotions, kirana-ondc, gst-config, kirana-gst-report, kirana-image-preprocessor, ocr-service, kirana-ai-tools, kirana-ai-ordering). All NEW models are prefixed `Elec*` (e.g. `ElecSerial`, `ElecWarrantyCard`, `ElecTechnician`, `ElecAmcContract`, `ElecExchange`, `ElecInstallBooking`, `ElecEmiScheme`, `ElecEwasteLog`, `ElecExtWarrantyNudge`, `ElecServiceAssignment`). All NEW lib files under `src/lib/elec-erp/`. All NEW API routes under `src/app/api/v1/electronics/` (extend existing — do not duplicate `/products`, `/sales`, `/service-requests`, `/warranty-lookup`, `/dashboard`). All NEW dashboard tabs live inside the existing `electronics-tab.tsx` (1,828 LOC) as new sub-tabs; new tab files added under `src/components/dashboard/tabs/elec-*.tsx` only when a sub-tab exceeds ~400 LOC.
> **Estimated total LOC:** ~16,000 across 3 phases (Phase 1: ~5,000; Phase 2: ~5,500; Phase 3: ~5,500).
> **Estimated effort:** 14-20 weeks (3 sequential phases).

---

## 1. Vision + Problem Statement

India's electronics + appliance retail sector is **₹9.0+ lakh crore (~USD 108 B) in 2025**, growing at 12-13% CAGR through 2030 (TechSci Research, IBEF, Growth Market Reports). It spans:

- **Smartphones**: 151 M units shipped in 2024 (+4% YoY), worth ~₹4.1 lakh crore (IDC, Alibaba Electronics); 5G share 77% in Q2 2024; Apple shipped record 4 M iPhones in Q3 2024.
- **Large appliances (AC/refrigerator/washing machine)**: ₹1.98 lakh crore (~USD 22.45 B) in 2024, projected to ₹3.03 lakh crore by 2027 (IBEF). India AC market alone: USD 6.15 B in 2025 (imarc); Voltas leads ~18.5-21% share (2 M+ units in FY23-24 — record).
- **Small appliances (microwave/mixer/grinder/air fryer/vacuum)**: ~₹40,000 cr in 2024, growing 11% CAGR.
- **IT (laptop/tablet/desktop)**: India PC market record 4.9 M units in Q3 2025; HP 26.6%, Lenovo 18%, Acer 15%, Dell 13.3%. PLI 2.0 (notified May 2023) approved 27 companies (HP, Dell, Lenovo, Acer, Asus, Apple, Samsung) with ₹464.66 cr invested; incentive ~5% (more than double the 2% in PLI 1.0).
- **Audio (TWS/speaker/soundbar)**: TWS shipments grew 34% YoY in 2023; boAt leads with 39% YoY growth; JBL, Noise, Boult, Mivi, Oppo make up rest.
- **TV**: ~₹35,000 cr in 2024; Samsung, LG, Sony, Xiaomi, OnePlus, TCL, Vu competing. 4K + 55"+ inch share rising 18% YoY.
- **Camera**: shrinking but premium (Sony Alpha, Canon EOS, Nikon Z) — niche retail.
- **Gaming**: ~₹3,500 cr in 2024 (consoles + accessories + games) — PS5, Xbox Series, Nintendo.
- **Accessories**: chargers, cases, earphones, USB-C cables, screen guards — ~₹25,000 cr in 2024.

**The retail footprint**:

- **Organised electronics retail**: ~₹2.4 lakh crore across ~10,000+ stores (Reliance Digital, Croma, Vijay Sales, Poorvika, Sangeetha, MyG, Adishwar, Mobilewala, Imagine (Apple), brand stores Samsung Smart Cafés, LG Best Shops, Sony Centres).
- **Unorganised multi-brand electronics + mobile shops**: ~1.5-2.0 Lakh stores across Tier 1/2/3 (single-owner mobile + appliance stores).
- **Online vs offline**: Online is 8% of retail in 2024 → projected 14% by 2028 (paymentscmi); Amazon India 454 M monthly visitors, Flipkart 202 M; electronics e-commerce ~$25.6 B in 2024 (~20% of total e-commerce). But offline still dominates high-touch categories (large appliances, ACs, TVs — customers want demo + installation).

**The problem (90% of unorganised multi-brand electronics retailers)**:

1. **Warranty chaos** — every dealer has a stack of physical warranty cards / paper invoices. Customer calls at 11 PM "my AC under warranty?": staff digs files for 10 min. PRD quote: "Customer asked about warranty at 11:30 PM. My AI answered in 3 seconds from the actual warranty card."
2. **No serial tracking** — customer returns "this Samsung TV is defective", dealer has 50 Samsung TVs sold in last 3 months — which serial? Without IMEI/serial tracking, no warranty lookup, no theft/blacklist check, no recalls.
3. **Service request manual** — phone call → staff writes complaint on paper → "I'll send a technician" → no SLA, no auto-routing by zone + speciality, no ETA to customer.
4. **Technician management scattered** — 2-5 technicians per dealer, no shared calendar, no rating, no leave tracking.
5. **EMI chaos** — Bajaj Finserv, HDFC, TVS Credit, IDFC First, ZestMoney (now shut) — each has different rate + tenure + no-cost EMI rules. Salesman cannot compute correctly without 5 mins on calculator.
6. **Exchange/buyback haggling** — customer brings old TV, dealer haggles for 5 mins on valuation. Conversion lost if dealer under-values.
7. **No extended warranty revenue** — dealers leave 5-15% commission on the table (Onsitego, GoWarranty partnerships).
8. **AMC (Annual Maintenance Contract) unmanaged** — AC dealers sell 100+ AMCs in March, but no renewal tracking, no SLA tracking — recurring revenue lost.
9. **Stock transfer between branches** — main shop ↔ godown, no live consolidated view.
10. **Festival offers manual broadcast** — Dhanteras/Diwali/Akshaya Tritiya — dealers want to broadcast to past buyers but no list.
11. **No product comparison** — "Samsung QLED vs LG OLED?" — staff don't recall all specs, miss conversion.
12. **No out-of-stock substitute** — "Samsung model unavailable?" — dealer doesn't know which LG/Whirlpool to suggest.
13. **No installation scheduling** — sale done, customer asks "when can you install?" — manual WhatsApp back-and-forth, missed slots.
14. **No e-waste tracking** — EPR compliance mandatory (15% in 2023-24, 20% in 2024-25, 70% by 2026); unorganised dealers don't track collected e-waste.
15. **GST/HSN per item varies** — 18% on mobiles/laptops, 12% on most appliances, 28% on luxury — manual errors.

**No competitor offers**: AI warranty card OCR + WhatsApp warranty lookup + serial/IMEI tracking + AI service request auto-routing + AMC management + exchange valuation via VLM + EMI calculator with live partner rates + extended warranty nudges + e-waste EPR tracking + voice-assisted billing + invoice QR code + brand service-center API integration in a single WhatsApp-first platform priced ₹500-5,000/month for small multi-brand electronics retailers.

**MindStack AI's Electronics vertical will**:
1. **Reuse** the existing 3 Prisma models (ElecProduct / ElecSale / ElecServiceRequest) + 8 API routes + 1,828-line dashboard tab — extend, do not duplicate.
2. **Reuse** the entire kirana stack (UniversalInvoice, InventoryItem, Supplier, StockMovement, etc.) for GST billing + inventory + supplier + banking + reports + festivals.
3. **Add serial/IMEI tracking** — every unit has a serial; warranty lookup by serial or phone; theft/blacklist check.
4. **Add warranty card OCR + structured extraction** — Z.AI VLM reads physical warranty card images, auto-populates warranty record. (Test asset already exists: `test-assets/test-warranty-card.png` + `test-assets/test-ocr-pipeline.mjs`.)
5. **Add warranty lookup** — customer WhatsApps "my AC warranty?" → bot looks up ElecSale by phone → instant warranty status (kills 20+ calls/day per dealer).
6. **Add technician management + service request workflow** — zones, specialities, availability, rating; auto-routing by zone + speciality + availability + SLA.
7. **Add installation scheduling** — book slot → assign technician → completion.
8. **Add exchange/buyback** — old product valuation with VLM image analysis + trade-in discount.
9. **Add AMC management** — contract creation, renewal reminders, service scheduling, SLA tracking.
10. **Add EMI calculator with live partner rates** — Bajaj/HDFC/TVS EMI schemes integrated (Phase 3 — partner API).
11. **Add extended warranty nudge** — 30 days before warranty expiry → WhatsApp "extend 2 years for ₹2,500".
12. **Add product comparison generator** — side-by-side specs comparison from ElecProduct.specs JSON.
13. **Add out-of-stock substitute** — AI recommends equivalent LG/Whirlpool based on specs match.
14. **Add festival offer broadcast** — Diwali/Dhanteras → auto-broadcast via existing AssetPromotion system.
15. **Add e-waste EPR tracking** — track e-waste items collected for EPR compliance + recycling partner coordination.
16. **Add energy efficiency scoring** — for appliance customers, show estimated electricity savings from 5-star vs 3-star.
17. **Add voice-assisted billing** — Z.AI ASR "sell one Samsung Galaxy S24" → draft sale.
18. **Add WhatsApp product catalog** — auto-push WhatsApp Business Catalogue from ElecProduct table.
19. **Add invoice QR code** — customer scans QR on invoice → digital warranty card + service history + extended warranty offer.
20. **Add ASSET catalog listing** — electronics storefront on ASSET app for hyperlocal discovery + click-and-collect.
21. **Add online order intake** — accept orders from Amazon/Flipkart/own website/ONDC; sync to ElecSale + UniversalInvoice.
22. **Add brand service-center API integration** — register service request directly with Samsung/LG/Whirlpool service centers (Phase 3).

---

## 2. Target Users — Three Personas

### Persona 1: **Multi-brand Electronics Dealer Dinesh** (Pune multi-brand electronics + appliance store)
- **Sub-type**: `multi_brand_retail` (sells TVs, ACs, refrigerators, washing machines, microwaves, mobiles, laptops, audio — 6-8 brands each, ~3,000 SKUs across categories)
- **Store**: 1 main shop + 1 godown (2 km away); 5 staff (2 salesmen, 1 cashier, 2 technicians)
- **Annual turnover**: ₹3-5 crore
- **GST**: B2B + B2C; e-invoice for B2B (turnover < ₹5cr — not yet mandatory, but starting FY26-27 will be)
- **Top pains**:
  - **Warranty chaos** — 8 phone calls/day asking "my Samsung AC under warranty?"; 5-10 min per call to dig paper invoices.
  - **Serial tracking** — 50 Samsung TVs sold last 3 months, customer returns 1, no serial → cannot verify warranty.
  - **Service request manual** — 15-20 complaints/month, paper book, no SLA tracking, no technician routing.
  - **EMI** — 60% of high-value sales (AC, TV, fridge, laptop) on EMI; Bajaj Finserv + HDFC + TVS — each has different rate.
  - **Exchange** — 30% of customers ask "old product valuation"; manual haggling, 5-10 min each.
  - **AMC** — sells ~120 AC AMCs/year (₹2,500 each); no renewal tracking → 40% lapse, lost ₹1.2 lakh/year.
  - **Extended warranty** — partner with Onsitego but salesperson forgets to upsell; loses 5-15% commission.
  - **Festival** — Dhanteras/Diwali — wants to broadcast to 2,000 past customers but no list + no WhatsApp broadcast tool.
  - **GST/HSN** — different HSN per category (8517 phones, 8418 refrigerators, 8528 TVs); manual errors.

### Persona 2: **Mobile + Accessories Multi-brand Reseller Maya** (Bangalore Indiranagar mobile + accessories shop)
- **Sub-type**: `mobile_accessories_retail` (sells mobiles + accessories + small appliances like earphones, smartwatches, power banks, chargers, USB-C cables — 10-15 brands, ~1,500 SKUs)
- **Store**: 1 shop, 3 staff (2 sales, 1 cashier)
- **Annual turnover**: ₹1-2 crore
- **GST**: B2C mostly; turnover < ₹5cr — e-invoice not mandatory yet
- **Top pains**:
  - **IMEI tracking** — every mobile has 2 IMEIs (dual SIM); theft prevention critical; needs blacklist check.
  - **Smartphone warranty** — 12-month manufacturer warranty + extended warranty nudge at 11 months.
  - **EMI** — 80% of mobile sales ≥ ₹15K on EMI; no-cost EMI from Bajaj/HDFC/TVS/ZestMoney-collapsed.
  - **Exchange** — old phone exchange (Now bankrupt ZestMoney replacement; customer wants to trade in iPhone 12 for 16).
  - **Fast-moving stock** — accessories turnover 30 days; needs reorder alerts.
  - **WhatsApp catalog** — wants to push WhatsApp Business Catalogue from her products.
  - **Bulk WhatsApp** — iPhone launch → broadcast to 1,000 past iPhone buyers.
  - **GST** — mobiles 18%, accessories 18%, charger 18%, smartwatch 18%; HSN 8517 phones, 8518/8543 accessories.

### Persona 3: **Appliance Dealer Anand** (Surat AC + refrigerator + washing machine dealer, authorized Voltas + LG + Samsung + Whirlpool + Godrej)
- **Sub-type**: `appliance_authorized_dealer` (sells large appliances — AC, fridge, washing machine, microwave, air fryer — 5 brands, ~400 SKUs)
- **Store**: 1 showroom + 1 godown + 4 technicians
- **Annual turnover**: ₹8-12 crore
- **GST**: B2B + B2C; turnover > ₹5cr → e-invoice mandatory for B2B; e-way bill for consignment ≥ ₹50K
- **Top pains**:
  - **Installation scheduling** — every AC sale needs installation slot; 4 technicians; manual coordination — 8-10 missed slots/month.
  - **AMC** — sells 200+ AMCs/year (₹3,500 each = ₹7 lakh); 50% lapse; lost ₹3.5 lakh/year.
  - **Service request workflow** — 50+ service calls/month; technician routing by zone; SLA tracking; needs ETA to customer.
  - **Warranty lookup** — 30+ calls/day "my AC not cooling, under warranty?"; serial lookup critical.
  - **Extended warranty** — Onsitego partner; salesperson forgets; loses commission.
  - **Brand service center** — register service request with Voltas/LG/Samsung/Whirlpool — currently manual phone call to brand call center.
  - **Energy efficiency** — customer asks "5-star vs 3-star AC electricity saving?" — needs calculator.
  - **E-waste** — collects 50+ old ACs/refrigerators per month for EPR compliance; needs tracking.
  - **GST/HSN** — AC 8415, fridge 8418, washing machine 8450, microwave 8516; 12% GST (28% on premium > ₹1L).
  - **Brand co-op** — manufacturer-funded campaigns (Diwali AC offers); needs tracking.

---

## 3. Market Sizing + Segment Breakdown (2024-25)

### 3.1 Total market size

| Source | Metric | 2024 | 2025 | 2026 (proj) | CAGR | URL |
|---|---|---|---|---|---|---|
| TechSci Research | India Consumer Electronics + Appliances | USD 86.08 B | — | — | 12.83% to 2030 | techsciresearch.com |
| Renub Research | India Consumer Electronics | — | USD 49.26 B | — | 8.10% to 2034 (USD 99.29 B) | renub.com |
| Imarc Group | India Consumer Electronics | — | USD 89.48 B | USD 95.34 B | 6.56% to 2034 (USD 158.44 B) | imarcgroup.com |
| Maximize Market Research | India Consumer Electronics | — | USD 93.47 B | — | — | maximizemarketresearch.com |
| Growth Market Reports | India Consumer Electronics | — | USD 92.7 B | — | — | growthmarketreports.com |
| IBEF | India household appliances (₹) | ₹1.98 lakh cr (USD 22.45 B) | — | ₹3.03 lakh cr (2027 proj) | ~12% | ibef.org |
| Fundle.ai | India organised electronics retail | ₹2.4 lakh cr | — | — | — | fundle.ai |
| Brickwork Ratings | India electronics e-commerce | USD 25.6 B (2024) | — | — | ~20% of total e-commerce | brickworkratings.com |

**Consolidated 2024-25 estimate (for PRD sizing):**
- **Total India consumer electronics + appliances retail: ~₹9.0 lakh crore (~USD 108 B)** in 2025
- **Offline organised retail: ~₹2.4 lakh crore (~26% of total)**
- **Unorganised retail: ~₹5.5 lakh crore (~61%) — 1.5-2.0 Lakh stores**
- **Online (Amazon + Flipkart + Tata Neu + JioMart + brand D2C): ~₹1.1 lakh crore (~12%)**

### 3.2 Segment-wise breakdown (2024-25)

| Segment | 2024 market size | Top brands | Notes |
|---|---|---|---|
| **Smartphones** | 151 M units (+4% YoY); ~₹4.1 lakh cr manufacturing | Xiaomi 18%, Samsung 17%, Apple 12% (value), Vivo 12%, Oppo 8%, Realme 7% | 5G share 77% in Q2 2024; 120 M 5G units shipped 2024; Apple Q3 2024 record 4 M iPhones |
| **PC (laptop/desktop/tablet)** | 13-15 M units/year; ~₹45,000 cr | HP 26.6%, Lenovo 18%, Acer 15%, Dell 13.3%, Asus 10% | Record 4.9 M Q3 2025; PLI 2.0 driving local manufacturing |
| **TV** | ~₹35,000 cr; ~15 M units | Samsung, LG, Sony, Xiaomi, OnePlus, TCL, Vu, iFFALCON | 4K 55"+ inch share growing 18% YoY; QLED + OLED premium segment |
| **Air Conditioner** | USD 6.15 B (2025); ~10 M units | Voltas 18.5-21%, Daikin 14-18%, LG 14%, Blue Star 14%, Samsung, Godrej, Hitachi | Voltas 2 M+ units FY23-24 (record); summer season Mar-Jun drives 70% sales |
| **Refrigerator** | ~₹22,000 cr; ~10 M units | LG 27%, Samsung 19%, Whirlpool 16%, Godrej 12%, Haier 11% | Direct cool vs frost-free; 5-star mandatory BEE rating |
| **Washing machine** | ~₹14,000 cr; ~7 M units | LG 21%, Samsung 17%, Whirlpool 14%, Bosch 11%, IFB 10% | Front-load growing 18% YoY; semi-automatic rural |
| **Microwave oven** | ~₹3,500 cr; ~2 M units | LG, Samsung, IFB, Bajaj, Morphy Richards | 28L+ convection dominant |
| **Small appliances (mixer/grinder/air fryer/vacuum/chimney)** | ~₹40,000 cr | Philips, Bajaj, Prestige, Havells, Bosch, Eureka Forbes | 11% CAGR; air fryer fastest growing |
| **Audio (TWS/speaker/soundbar)** | TWS +34% YoY (2023) | boAt 39% YoY, Noise, Boult, JBL, Oppo, Mivi, Sony, Apple AirPods | TWS dominant form factor |
| **Camera** | ~₹3,000 cr (shrinking) | Sony Alpha, Canon EOS, Nikon Z, GoPro, Insta360 | Premium niche; mirrorless growth |
| **Gaming** | ~₹3,500 cr | Sony PS5, Microsoft Xbox Series, Nintendo, Asus ROG | Console + accessories + games |
| **Accessories (charger/case/screen guard/USB-C cable/power bank)** | ~₹25,000 cr | boAt, Noise, Syska, Mi, Apple, Samsung, Anker, Portronics | Fast-moving; 30-day turnover |
| **Smart home (smart speaker/hub/IoT)** | APAC USD 46.61 M (2024) → USD 61.04 M (2025) | Amazon Alexa, Google Nest, Apple HomePod, boAt, Mi, Wipro | 12-15% CAGR; fastest emerging category |

### 3.3 Retail footprint (2024-25)

| Chain / Store type | Stores (2024-25) | Notes |
|---|---|---|
| **Reliance Digital** (large format) | 500+ stores + 3,000+ JioMart Digital (small format) | pan-India; largest organised chain by revenue |
| **Croma** (Tata) | 600+ stores | pan-India; strong in metro + Tier 1 |
| **Vijay Sales** | 130+ stores | Mumbai + Pune + Gujarat + Delhi NCR; multi-brand electronics |
| **Poorvika Mobiles** | 250+ stores | South India (TN, Karnataka, Kerala, AP, Telangana) |
| **Sangeetha Mobiles** | 700+ stores | South India; mobile-focused |
| **MyG Digital** | 70+ stores | Kerala; multi-brand electronics |
| **Adishwar** | 50+ stores | Gujarat |
| **Imagine (Apple authorized)** | 100+ stores | Apple premium reseller |
| **Brand stores (Samsung Smart Café, LG Best Shop, Sony Centre, Bosch Experience Centre, Whirlpool brand store, Voltas brand store)** | 5,000+ combined | Brand-exclusive |
| **Unorganised multi-brand electronics + mobile shops** | ~1.5-2.0 Lakh stores | Tier 1/2/3 — single-owner; our core target segment |
| **Online (Amazon + Flipkart + Tata Neu + JioMart + brand D2C)** | 4 platforms | 12% of total; ~₹1.1 lakh cr; Amazon 454 M monthly visitors, Flipkart 202 M |

### 3.4 Tier-wise distribution
- **Tier 1 (metros + state capitals)**: ~25% of stores, ~40% of revenue (high ASP, premium brands)
- **Tier 2 (district HQ)**: ~35% of stores, ~35% of revenue (mid-segment)
- **Tier 3 + rural**: ~40% of stores, ~25% of revenue (entry-level + accessories)

### 3.5 Growth outlook
- **2024-27 CAGR**: ~12% overall (TechSci)
- **Smartphones**: 4-7% volume CAGR; 18% value CAGR (5G + premium shift)
- **Appliances**: 11-14% CAGR (rural penetration + premium features)
- **Audio/TWS**: 28-34% CAGR (fastest)
- **Smart home**: 12-15% CAGR (emerging)

---

## 4. Recent Developments 2024-25 (regulatory + industry shifts)

### 4.1 PLI Scheme 2.0 for IT Hardware (notified May 2023, operational 2024-25)
- **27 companies approved** under PLI 2.0 (HP, Dell, Lenovo, Acer, Asus, Apple supplier Foxconn, Samsung, Rising Stars Hi-Tech, etc.)
- **6 Greenfield + 21 Brownfield** companies
- **Cumulative investment ₹464.66 crore** (PIB)
- **Incentive: ~5% on net incremental sales** (more than double the 2% in PLI 1.0)
- **Categories**: laptops, tablets, all-in-one PCs, servers, small form factor PCs
- **Target**: Make India a USD 300 Bn electronics manufacturing hub by 2026
- **Impact on retail**: More local laptops/tablets → shorter supply chain, lower landed cost, faster dealer fulfilment.

Sources: meity.gov.in (List-of-companies-approved-under-PLI-Scheme-2.0-for-IT-Hardware), pib.gov.in, economictimes.indiatimes.com, business-standard.com.

### 4.2 BIS Compulsory Registration Scheme (CRS) — 80+ product categories
- **CRS mandatory for**: laptops, mobiles, batteries, adapters, USB scanners, household adapters, microwave ovens, ACs, refrigerators, washing machines, TVs, audio equipment, power banks, smart watches, etc.
- **80+ electronic + IT product categories** under CRS since 2012 (MeitY-notified)
- **Standby HDDs added to mandatory CRS** (May 2026) — list keeps expanding
- **BIS IS standards**: IS 13252 (Part 1):2010 for USB scanners/adapters; IS 302 (Part 1):2024 for household adapters; IS 16046 for lithium batteries
- **No factory inspection for CRS** (unlike BIS ISI mark) — but lab testing from BIS-recognised labs mandatory
- **Penalty for non-compliance**: up to ₹50,000 + 6 months imprisonment

Sources: blogs.compliancecalendar.in, productapproval.net, psrcompliance.com, anasascgroup.wixsite.com, globalomega.com.

### 4.3 E-waste Management Rules 2023 (EPR framework)
- **Notified**: April 2023; effective FY 2023-24
- **EPR (Extended Producer Responsibility) targets** (Schedule III):
  - **FY 2023-24: 15%** of e-waste generated (based on historical sales 2022-23)
  - **FY 2024-25: 20%**
  - **FY 2025-26 onwards: 20%** (with progressive increase to **70% by 2026** per LinkedIn industry reports)
- **Producers + Bulk Consumers + Recyclers** must register on CPCB EPR portal
- **106 product categories** covered (increased from 21 earlier)
- **EPR certificates tradeable** — producers with surplus can sell to those with deficit
- **Bulk consumers** (corporates using ≥100 units) must file annual returns
- **Retailers as collection points**: Many brands (Samsung, Voltas, LG) partner with retailers for in-store take-back — dealer gets EPR credit.
- **Penalty**: up to ₹1 lakh + environmental compensation

Sources: globalriskcommunity.com (E-Waste Management Rules in India 2026: Complete Guide), linkedin.com (Naved Ansari), btgadvaye.com (Navigating India's E-Waste Regulation), eprnexuss.com.

### 4.4 Right to Repair framework (Dept of Consumer Affairs, 2023)
- **Launched March 2023** (Consumer Affairs Ministry)
- **4 sectors covered**: consumer durables, electronic devices, automobiles, farming equipment
- **Manufacturers must**: provide repair manual, spare parts, software updates for 7 years
- **Goal**: extend product life + reduce e-waste + empower third-party repair shops
- **No standalone law yet** — currently framework + voluntary guidelines
- **Expected**: formal Right to Repair Act by 2026
- **Impact on retailers**: third-party service + AMC market opens; dealers can offer repair services for brands not their own.

Sources: livemint.com (Mar 15, 2023), outlookbusiness.com, scribd.com (Right to Repair Movement in India, Apr 2025), beebom.com, shankariasparliament.com.

### 4.5 USB-C mandatory charging port (BIS, March 2025)
- **Government mandate** (Dept of Consumer Affairs + MeitY + BIS)
- **Phased roll-out**:
  - **Smartphones: USB-C mandatory since March 2025** (BIS notified)
  - **Tablets: USB-C mandatory since March 2026**
  - **Laptops: USB-C by end-2025 / early 2026** (industry agreement)
- **Exemptions**: feature phones, low-cost devices, wearables (small form factor)
- **Goal**: reduce e-waste (chargers) + interoperability
- **Impact on retailers**: clearance sale on micro-USB stock (Jan-Mar 2025), USB-C cable inventory ramp-up; accessories SKU mix shift.

Sources: communicationstoday.co.in (Jan 2023), royalstar.co.in (Aug 2026), content.techgig.com (Jan 2023), techenclave.com (Dec 2022), knnindia.co.in (Nov 2022), tech.hindustantimes.com (Nov 2022).

### 4.6 BEE Star Rating (Bureau of Energy Efficiency)
- **Mandatory for**: ACs, refrigerators, washing machines, TVs, water heaters, ceiling fans, distribution transformers, agricultural pump sets
- **Labelling program**: 1-star (lowest efficiency) to 5-star (highest)
- **2024-25 update**: New India AC Policy 2023 mandates 10% annual efficiency improvement rate; 5-star inverter ACs dominant in metro markets
- **AC@24 campaign**: BEE mandated default AC temp set to 24°C (voluntary)
- **Impact on retailers**: energy savings calculator becomes a sales tool ("5-star saves ₹3,500/year vs 3-star")

Sources: scribd.com (India's Room AC Policy Overview 2023), timesofindia.indiatimes.com (Jan 2024), compass.rauias.com, registerkaro.in.

### 4.7 RBI Digital Lending Guidelines (June 2022, June 2023, 2025 update)
- **June 2022**: RBI prohibited loading prepaid instruments (PPIs) with credit lines → killed BNPL prepaid model
- **Sept 2022**: Digital Lending Guidelines (DLG) issued — Lending Service Providers (LSPs) must partner with Regulated Entities (REs = banks + NBFCs)
- **June 2023**: FAQ clarifications — data localization, KFS (Key Fact Statement) mandatory, cooling-off period (7 days), no automatic recovery without consent
- **2024-25**: 2025 DLG update — BNPL platforms must operate exclusively with REs; ZestMoney shut down (Oct 2023); LazyPay restructured; Simpl moved to RE partnership
- **Impact on EMI partners**: Bajaj Finserv, HDFC, TVS Credit, IDFC First = REs (NBFC); merchant can integrate directly; no PPI-based BNPL.

Sources: rbi.org.in (Nov 2021 + June 2022), papers.ssrn.com (Rane 2026), academicjournal.ijraw.com (Mar 2025), ipandlegalfilings.com (Apr 2026), cybersigmacs.com, forum.nls.ac.in.

### 4.8 ONDC (Open Network for Digital Commerce)
- **Government-backed open digital network** (DPI initiative, launched 2022; scaled 2024-25)
- **Mandates**: interoperability across e-commerce platforms; onboarding of small retailers; compliance with digital transaction standards
- **Categories live on ONDC**: grocery, food, electronics (limited), mobility (Bounce EV Sep 2026), B2B
- **Impact on electronics retailers**: small multi-brand dealers can list on ONDC + accept orders through any buyer app (Paytm, Mystore, Craftsvilla, etc.); no need to integrate with Amazon/Flipkart individually
- **2024-25 milestone**: ONDC network GMV crossed ₹10,000 cr; ~50,000 sellers onboarded across categories

Sources: indianretailer.com (Sep 2026), ssmobile.com, kenresearch.com, smestreet.in (Jan 2025), researchgate.net, kapilkhandelwal.com.

### 4.9 Other 2024-25 developments
- **GST e-invoice threshold**: Mandatory for B2B ≥ ₹5 cr turnover (was ₹100 cr → ₹50 cr → ₹20 cr → ₹10 cr → ₹5 cr); electronics retailers crossing ₹5cr need to onboard.
- **GST e-way bill**: For consignment ≥ ₹50,000 (inter-state) — electronics retailers regularly hit this for ACs/TVs/laptops.
- **DPDP Act 2023 (Digital Personal Data Protection)**: Consent-based data processing; breach notification within 72h; penalty up to ₹250 cr. Electronics retailers collect phone + email + address + delivery details — must obtain consent + handle erasure requests.
- **Consumer Protection Act 2019 (e-commerce rules)**: Mandatory display of seller name + address + GSTIN; return/refund policy; grievance officer; no dark patterns.
- **IRDAI Extended Warranty**: Use-and-File procedure (2024) — extended warranty products sold as either insurance (regulated by IRDAI) or service contract (regulated by Consumer Protection Act). Onsitego, GoWarranty = insurance model; dealers can sell either.
- **Smart home / IoT expansion**: APAC USD 46.61 M in 2024 → USD 61.04 M in 2025; dealers stocking smart speakers, smart lights, smart locks, IoT hubs.

---

## 5. Regulations + Compliance (2024-25 exact thresholds)

### 5.1 GST slabs by product category

| Category | HSN | GST % | Notes |
|---|---|---|---|
| Smartphones / mobile phones | 8517 | 18% (9+9) | Reduced from 31.3% (pre-2020); 79% of 2024 shipments are 5G |
| Laptops / desktops / tablets / servers | 8471 | 18% | Exempted NIL for ₹1 Lakh laptops? No — 18% standard |
| Televisions | 8528 | 18-28% | 18% on standard LED/4K; 28% on luxury > ₹1 Lakh? Actually 18% on most; 28% on ultra-large premium > 32" OLED? — varies by spec, mostly 18% |
| Refrigerators | 8418 | 12-18% | 12% on standard; 18% on premium (250L+ inverter) — depends on classification |
| Air conditioners | 8415 | 12-28% | 12% on standard window/split up to 2 ton; 28% on premium inverter + 5-star (luxury classification); rate is mostly 28% from Jul 2017 onwards |
| Washing machines | 8450 | 12-18% | 12% semi-automatic; 18% fully-automatic + front-load |
| Microwave ovens | 8516 | 18% | Standard |
| Water purifiers | 8421 | 12-18% | 12% non-electric; 18% electric RO/UV |
| Vacuum cleaners | 8508 | 28% | Luxury classification |
| Cameras | 8525 | 18-28% | 18% DSLR/mirrorless; 28% on premium (cinema cameras) |
| Audio (speakers, TWS, soundbars) | 8518 | 18% | Standard |
| Power banks / chargers | 8504/8543 | 18% | Standard |
| USB-C cables / accessories | 8544 | 18% | Standard |
| Smart watches / wearables | 8517/9102 | 18% | Mixed — smart watch with SIM = 8517 (18%); without = 9102 (5%? or 18% if "smart") |
| Smart speakers / IoT hubs | 8518/8517 | 18% | Standard |
| Gaming consoles | 9504 | 18-28% | PlayStation/Xbox ~28% |
| Lithium-ion batteries | 8507 | 18% | Standard |
| Extended warranty / AMC (service) | 9985/9997 | 18% | Service contract taxed at 18% |

Sources: gstvidhi.com (GST Rates And HSN On Mobile / Telecommunication), taxreply.com (HSN 85167100), billclap.com (HSN 851769), news18.com (Has Govt Reduced GST On Home Appliances And Mobiles — Jul 2023).

### 5.2 HSN codes (most common)

| HSN | Description |
|---|---|
| 8517 | Telephones, smartphones, aerials, parts |
| 8471 | Computers (laptops, desktops, tablets, servers) |
| 8528 | Televisions, monitors, projectors |
| 8418 | Refrigerators, freezers |
| 8415 | Air conditioners |
| 8450 | Washing machines |
| 8421 | Water purifiers, filters |
| 8508 | Vacuum cleaners |
| 8516 | Microwave ovens, electric water heaters, electric irons |
| 8525 | Cameras, camcorders |
| 8518 | Audio (speakers, headphones, TWS, soundbars) |
| 8504 | Power banks, chargers, transformers |
| 8507 | Lithium-ion batteries |
| 8543 | Electrical machines (power banks, accessories) |
| 8544 | Cables, USB-C cables |
| 9102 | Smart watches (wrist watches) |
| 9504 | Gaming consoles |

### 5.3 BIS Compulsory Registration Scheme (CRS) — must-have certifications

| Product | IS Standard |
|---|---|
| Laptops / notebooks | IS 13252 (Part 1):2010 |
| Mobile phones | IS 13252 (Part 1):2010 |
| Tablets | IS 13252 (Part 1):2010 |
| USB scanners | IS 13252 (Part 1):2010 |
| Household adapters | IS 302 (Part 1):2024 |
| Lithium-ion batteries | IS 16046 |
| Power banks | IS 13252 (Part 1):2010 |
| Smart watches | IS 13252 (Part 1):2010 |
| Microwave ovens | IS 302 (Part 2-6) |
| ACs | IS 1391 (Part 1) |
| Refrigerators | IS 1576 |
| Washing machines | IS 1414 (Part 1) |
| Televisions | IS 616 |
| Audio equipment | IS 616 |
| Smart speakers | IS 616 |

80+ product categories under CRS since 2012 (MeitY-notified). Standalone HDDs added May 2026.

### 5.4 E-waste EPR registration (CPCB portal)

- **Producers** (brands/manufacturers/importers): Must register on CPCB EPR portal; file annual returns; meet collection targets (15% / 20% / 20% / 70%).
- **Bulk consumers** (using ≥100 units of covered electronics): Annual return filing.
- **Retailers** (as collection points): Partner with producers / PRO (Producer Responsibility Organisation); issue e-waste receipt; track items.
- **Recyclers / dismantlers**: CPCB-authorised; issue EPR certificates.
- **EPR certificates tradeable** — surplus → deficit.

### 5.5 BEE star rating (mandatory labelling)

| Product | Mandatory? |
|---|---|
| Room ACs (up to 2 ton) | Yes |
| Refrigerators (frost-free + direct cool) | Yes |
| Washing machines | Yes (energy + water) |
| TVs | Yes |
| Water heaters (geysers) | Yes |
| Ceiling fans | Yes (since 2022) |
| Distribution transformers | Yes |
| Agricultural pump sets | Yes |
| Induction cooktops | Yes (since 2023) |
| Microwave ovens | Voluntary |
| Air fryers / OTG | Voluntary |

### 5.6 Consumer Protection Act 2019 + E-commerce Rules 2020

- **Mandatory display**: seller name, address, GSTIN, contact, return/refund policy
- **Grievance officer**: must be named + contactable + respond within 48h
- **No dark patterns**: misleading countdown timers, fake urgency, bait-and-switch
- **Warranty returns**: manufacturer warranty terms disclosed at point of sale
- **Country of origin**: mandatory disclosure (post-2020 Galwan)
- **Refund timeline**: within 14 days of returned product receipt

### 5.7 DPDP Act 2023 (Digital Personal Data Protection)

- **Consent**: explicit, specific, informed for personal data processing
- **Purpose limitation**: data used only for stated purpose
- **Data principal rights**: access, correction, erasure, grievance, nomination
- **Breach notification**: within 72 hours to Data Protection Board + affected individuals
- **Penalty**: up to ₹250 crore per violation
- **Impact on electronics retailers**: customer phone + email + address + delivery + warranty records = personal data; must obtain consent; handle erasure requests (de-link warranty record from customer name on request); 72h breach notification.

### 5.8 IRDAI Extended Warranty Regulations (2024)

- **Use-and-File Procedure (2024)**: insurers can launch products without prior approval; file within 7 days of launch.
- **Extended warranty as insurance**: regulated by IRDAI (Onsitego underwritten by Bajaj Allianz, GoWarranty underwritten by ICICI Lombard).
- **Extended warranty as service contract**: regulated by Consumer Protection Act 2019 (no IRDAI oversight) — dealer can offer directly.
- **2024 changes**: Simplified disclosures (effective April 1, 2024) — insurance companies must furnish essential policy details to customers at point of sale.

---

## 6. Best Electronics Retail ERP Vendors in India (with pricing + target segment)

| Vendor | Pricing (2024-25) | Target segment | Strengths | Weaknesses for electronics retail |
|---|---|---|---|---|
| **Tally Prime Silver** (single user) | ₹22,500 + 18% GST = ₹26,550 one-time; TSS renewal ₹4,500/yr | MSME accounting (retailers, traders, small businesses) | De facto standard for accounting; GST-e-invoice-e-way; desktop + remote | No serial/IMEI tracking; no warranty/AMC; no service workflow; no technician; no EMI calculator; no AI; desktop-first |
| **Tally Prime Gold** (multi-user) | ₹67,500 + 18% GST = ₹79,875 one-time; TSS ₹13,500/yr | Mid-size MSMEs (multi-user accounting) | Multi-user; same as Silver | Same gaps as Silver |
| **Tally Prime Subscription** (cloud, since 2022) | ₹1,800/mo Silver; ₹5,400/mo Gold | Cloud-first MSMEs | Cloud; mobile app | Subscription fatigue; same feature gaps |
| **Vyapar** | ₹2,500 (1 yr) / ₹6,500 (3 yr) / ₹9,000 (lifetime); mobile + desktop | Very small businesses (mobile + desktop) | GST billing + inventory + barcode + mobile app | No serial/warranty/AMC; no service workflow; no EMI; shallow reports; no AI |
| **Marg ERP 9+** | ₹5,550 (Nano) / ₹10,300 (Basic) / ₹13,900 (Pro) / ₹25,000 (Enterprise) | Multi-vertical retail (pharma, electronics, FMCG, jewellery, garment) | Vertical-aware (electronics vertical exists); multi-warehouse | Desktop; serial/warranty shallow; no AMC; no service workflow; no AI; no WhatsApp |
| **Ginesys** / Ginesys One | ₹25,000-1,00,000 (one-time + annual maintenance) | Retail chains (apparel, electronics, FMCG) with POS | Retail chain ERP with POS; multi-branch; GST-e-invoice | Expensive for small dealers; no warranty/AMC; no service workflow; desktop + cloud hybrid |
| **Rapolitics / EazyRetail / EasyRetail** | ₹15,000-50,000 one-time | Small multi-brand retailers | Inventory + billing + GST | Niche; declining; no AI; no service/warranty |
| **Retail Pro** (international) | $50-200/user/month + implementation | Mid-large multi-brand retail chains | International; POS + inventory + CRM | Expensive; India-specific GST/e-invoice add-on; no service workflow |
| **Lightspeed POS** (international cloud) | $69-199/mo per register | Cloud-first retailers; omnichannel | Cloud; POS + inventory + e-commerce integration | India GST add-on; no warranty/AMC; no service workflow |
| **Erply** (international cloud POS) | $49-199/mo per register | SMB retail with multi-location | Cloud; multi-store; inventory; B2B | India GST add-on; no warranty; no service |
| **NimbusForte / Grapes Digital** (electronics-specific) | ₹15,000-50,000 one-time | Electronics dealers | Electronics vertical; serial; warranty; service | Desktop; niche; outdated; no AI; no WhatsApp |
| **Samsung / LG / Whirlpool brand service management software** | Brand-provided (free with dealership) | Authorized brand dealers | Brand-specific service + AMC + technician | Brand-locked; cannot manage other brands; only for authorized service centers |
| **AMC / Service management tools**: Zoho Desk, Freshdesk, HappyFox, ServiceDesk Plus | ₹500-2,000/user/month | Any service business | Helpdesk + ticket + SLA + knowledge base | Generic; not electronics-aware; no serial/warranty lookup; no billing |
| **Extended warranty platforms**: Onsitego, GoWarranty, CoverFox | 5-15% commission on warranty price | Retailers (Amazon, Croma, Vijay Sales) | Pre-built extended warranty plans; insurance-backed; merchant API | Commissions are theirs; retailer can't customize plans; depends on partner coverage |
| **Open-source ERPNext** | Free (self-host) + ₹1,000/user/month (cloud) | SMB retail + manufacturing | Retail module + manufacturing + accounts + GST India add-on | No serial/IMEI tracking for electronics; no warranty card OCR; no AMC; no service workflow; no AI |
| **Open-source Odoo** (Community free / Enterprise €24.90/user/month) | Free Community / Enterprise subscription | SMB retail + wholesale | POS + inventory + CRM + manufacturing + many modules | Same gaps as ERPNext for electronics; India GST add-on extra; no warranty/AMC; no AI |

### 6.1 Why MindStack AI wins

- **All-in-one**: GST billing + serial/IMEI + warranty card OCR + warranty lookup + AMC + service workflow + technician + installation + exchange + EMI calculator + extended warranty nudge + product comparison + voice billing + WhatsApp catalog + invoice QR + ASSET listing + brand service center API + e-waste EPR — in a single WhatsApp-first platform.
- **Priced for India**: ₹500-5,000/month for small dealers (vs Tally Prime ₹26,550 one-time + Vyapar ₹2,500/yr + Marg ₹5,550 + Ginesys ₹25K).
- **AI-native**: Z.AI VLM warranty card OCR + Z.AI VLM exchange valuation + Z.AI ASR voice billing + Z.AI LLM service routing + product comparison + extended warranty nudge — none of the competitors have this.
- **Multi-channel**: WhatsApp + Instagram + Website + ASSET app + voice + email — competitors are desktop/web only.
- **India-specific compliance**: GST + e-invoice + e-way bill + BIS CRS + EPR + BEE + DPDP + IRDAI extended warranty + Consumer Protection Act — out of the box.

---

## 7. Must-have features for Electronics Retail ERP

### 7.1 Catalog + Inventory (Phase 1)

1. **Multi-brand product catalog with detailed specs** — per-product JSON: `{screen, processor, RAM, storage, capacity, energy_rating, connectivity, color, dimensions, weight, warranty_months, in_box, hsn_code, gst_rate, brand, model}`. Categories: Mobile, Laptop, TV, AC, Refrigerator, Washing Machine, Microwave, Audio, Camera, Gaming, Smart Home, Accessories.
2. **Serial number / IMEI tracking per unit** — every unit has a serial (or IMEI for mobiles). `ElecSerial` model: productId, saleId?, serialNumber (unique per tenant), imei1?, imei2? (for dual SIM mobiles), barcode, status (in_stock/sold/returned/exchanged/scrapped), receivedAt, soldAt?.
3. **Batch / lot tracking** (for product recalls) — `batchNo` on ElecProduct + ElecSerial; recall lookup by batch.
4. **Barcode / QR code scanning** — billing + stock verification via mobile camera (reuse kirana-barcode).
5. **Reorder alerts + auto-PO** — when ElecProduct.stockQuantity < reorderLevel, generate PurchaseOrder draft (reuse kirana-purchase-orders).
6. **Stock transfer between branches/godowns** — main shop ↔ godown; consolidated multi-branch view.
7. **Supplier management**: brand distributors → stockists → dealer → consumer chain (reuse Supplier + Contact models).

### 7.2 Sales + Billing (Phase 1)

8. **GST billing with HSN routing per product** — each ElecProduct has hsnCode + gstRate; UniversalInvoice auto-routes CGST/SGST (intra-state) vs IGST (inter-state) via place-of-supply (reuse kirana-gst).
9. **e-invoice (IRN + QR)** — mandatory for B2B ≥ ₹5 cr turnover; reuse kirana-gst e-invoice integration.
10. **e-way bill** — for consignment ≥ ₹50,000 (inter-state); reuse kirana-gst e-way bill.
11. **Multi-mode payment**: cash, UPI, card, EMI, split (cash + EMI), loyalty points, exchange credit.
12. **Invoice QR code** — customer scans QR on invoice → opens digital warranty card + service history + extended warranty offer.
13. **Festival offer / discount management** — Diwali/Dhanteras/Akshaya Tritiya/Ganesh Chaturthi offers; reuse kirana-promotions.

### 7.3 Warranty + Service (Phase 1 + 2)

14. **Warranty management** — standard warranty (from product's warrantyMonths), extended warranty (optional purchase), warranty card upload (OCR-extract).
15. **Warranty card OCR + structured extraction** — Z.AI VLM reads physical warranty card images, extracts brand, model, serial, warranty period, terms, exclusions → auto-populates `ElecWarrantyCard`.
16. **Warranty lookup by phone** — customer WhatsApps "my AC warranty?" → bot looks up ElecSale by phone → instant warranty status (kills 20+ calls/day per dealer).
17. **Warranty lookup by serial** — customer service enters serial → instant warranty + service history.
18. **AMC (Annual Maintenance Contract) management** — contract creation, renewal reminders, service scheduling, SLA tracking, contract price, terms.
19. **Service request workflow** — create → assign technician → diagnose → quote → repair → deliver. Status: pending → diagnosed → in_progress → completed → rejected → escalated. (Existing ElecServiceRequest model — extend.)
20. **Technician management** — zones, specialities (AC, washing machine, TV, mobile, refrigerator, laptop, audio), availability calendar, rating, leaves.
21. **Service request auto-routing** — AI assigns technician by zone + specialty + availability + rating (Phase 2 AI).
22. **Installation scheduling** — book slot → assign technician → completion. (ElecInstallBooking.)
23. **Service SLA tracking** — response time + resolution time vs SLA per contract; escalation alerts.

### 7.4 Exchange + EMI (Phase 1 + 2)

24. **Exchange / buyback** — old product valuation, trade-in discount, condition scoring (excellent/good/fair/poor), photo upload.
25. **Exchange valuation via image AI** — customer sends old product photo → Z.AI VLM estimates condition + valuation (Phase 2 AI).
26. **EMI calculator with live partner rates** — Bajaj/HDFC/TVS/IDFC First EMI schemes; no-cost EMI detection; tenure (3/6/9/12/18/24/36 months).
27. **EMI application integration** — Bajaj/HDFC EMI partner API (Phase 3); pre-approved offers check.

### 7.5 CRM + Reports (Phase 1 + 2)

28. **Customer CRM** — purchase history, warranty status, service history, contact info, loyalty tier.
29. **Reports**: sales by brand, sales by category, profit margin, stock valuation, technician productivity, service turnaround time, AMC renewal rate, exchange conversion rate, EMI conversion rate, festival campaign ROI.
30. **Customer reviews + ratings** — post-service review capture (Google review request).
31. **Loyalty program** — points, tiers (Bronze/Silver/Gold/Platinum), redeem against future purchase.

### 7.6 Differentiating / out-of-the-box MindStack AI features (Phase 2 + 3)

32. **Product comparison generator** — "Samsung QLED vs LG OLED?" → side-by-side specs comparison from ElecProduct.specs JSON → recommendation by use-case (gaming/bright living room/cinema).
33. **Out-of-stock substitute** — Samsung unavailable? AI recommends equivalent LG/Whirlpool based on specs match.
34. **Festival offer broadcast** — Diwali/Dhanteras → auto-broadcast offers to past buyers + enquiries via existing AssetPromotion system.
35. **Extended warranty nudge** — 30 days before warranty expiry → WhatsApp "extend 2 years for ₹2,500 — covers compressor, PCB, sensor".
36. **AMC renewal nudge** — 30 days before AMC expiry → WhatsApp "renew AMC for ₹3,500 — covers 2 service visits + parts".
37. **WhatsApp product catalog** — auto-push WhatsApp Business Catalogue from ElecProduct table.
38. **Bulk WhatsApp broadcast** — targeted offers (e.g. AC service to all AC buyers before summer).
39. **Smart home / IoT integration** — for IoT products, auto-register serial with the manufacturer's smart home platform.
40. **E-waste collection management** — track e-waste items collected from customers for EPR compliance + recycling partner coordination.
41. **Energy efficiency scoring** — for appliance customers, show estimated electricity cost savings from 5-star vs 3-star.
42. **Voice-assisted billing** — "sell one Samsung Galaxy S24" → Z.AI ASR transcribes → parse → create draft sale.
43. **Onsitego/GoWarranty integration** — sell extended warranty as a service at point of sale (Phase 3).
44. **Invoice QR code** — customer scans QR on invoice → opens digital warranty card + service history + extended warranty offer.
45. **Brand service center API** (Samsung/LG/Whirlpool) — register service request directly with brand call center (Phase 3).
46. **ASSET catalog listing** — electronics storefront on ASSET app for hyperlocal discovery + click-and-collect.
47. **Online order intake** — accept orders from Amazon/Flipkart/own website/ONDC; sync to ElecSale + UniversalInvoice.

---

## 8. Differentiating / Out-of-the-box MindStack AI Features (India-specific)

### 8.1 Warranty Hub (the killer differentiator)

- **Warranty card OCR + structured extraction** — Z.AI VLM reads physical warranty card images, extracts brand, model, serial, warranty period, terms, exclusions → auto-populates `ElecWarrantyCard` linked to `ElecSale`. Test asset already exists: `test-assets/test-warranty-card.png` + `test-assets/test-ocr-pipeline.mjs` + `test-assets/generate-warranty-card.mjs`.
- **Warranty lookup by phone** — customer WhatsApps "my AC warranty?" → bot looks up ElecSale by customerPhone → instant warranty status. Kills 20+ calls/day per dealer.
- **Warranty lookup by serial** — customer service enters serial → instant warranty + service history.
- **Warranty lookup by invoice number** — customer enters invoice number → instant warranty.
- **Extended warranty nudge** — 30 days before warranty end → WhatsApp "extend 2 years for ₹2,500 — covers compressor, PCB, sensor".
- **AMC renewal nudge** — 30 days before AMC expiry → WhatsApp "renew AMC for ₹3,500 — covers 2 service visits + parts".
- **Invoice QR code** — customer scans QR on invoice → opens digital warranty card + service history + extended warranty offer (web app, no download).

### 8.2 Service Hub

- **Service request auto-routing** — AI assigns technician by zone + specialty + availability + rating. SLA-aware.
- **Technician mobile app** — see today's jobs, mark arrived / diagnosed / repaired / completed, upload photos of work, capture customer signature + rating.
- **Customer ETA notification** — "Technician Tek Chand will arrive Sat 11 AM. Click to track." (live ETA via lat/long).
- **Service history RAG** — "what was wrong with my AC last service?" → bot answers from past ElecServiceRequest.notes.
- **Brand service center API** — for warranty claims, register with Samsung/LG/Whirlpool brand call center directly (Phase 3).
- **Service review capture** — 24 hr after service → "rate 1-5 + Google review link".

### 8.3 Sales Hub

- **Product comparison generator** — "Samsung QLED vs LG OLED?" → side-by-side specs from ElecProduct.specs JSON + recommendation.
- **Out-of-stock substitute** — Samsung unavailable? AI recommends equivalent LG/Whirlpool based on specs match (screen size, price range, energy rating).
- **EMI calculator with live partner rates** — Bajaj/HDFC/TVS EMI schemes; no-cost EMI detection; instant quote.
- **Exchange valuation via image AI** — customer sends old product photo → Z.AI VLM estimates condition + valuation in 4 seconds.
- **Energy efficiency scoring** — "5-star AC saves ₹3,500/year vs 3-star" → ROI calculator.
- **Voice-assisted billing** — "sell one Samsung Galaxy S24 256GB graphite to Rahul Sharma phone 98XXX" → Z.AI ASR → draft sale created.
- **Festival offer broadcast** — Diwali/Dhanteras → auto-broadcast via existing AssetPromotion system to past buyers + enquiries.

### 8.4 Compliance Hub

- **E-waste EPR tracking** — track e-waste items collected from customers for EPR compliance + recycling partner coordination. Auto-generate EPR report for producer partner.
- **BIS CRS certificate tracking** — per product, track BIS CRS certificate validity; alert before expiry.
- **BEE star rating display** — mandatory BEE star rating label display on catalog + invoice.
- **GST/HSN routing** — per-product HSN + GST rate; auto CGST/SGST vs IGST; e-invoice for B2B ≥ ₹5cr; e-way bill for ≥ ₹50K.
- **DPDP consent + erasure** — customer data consent capture at point of sale; handle erasure requests (de-link warranty from name on request).

### 8.5 Growth Hub

- **WhatsApp Business Catalogue auto-sync** — push catalog from ElecProduct table to WhatsApp Business Catalogue (WAP message templates already exist in whatsapp-templates.ts).
- **ASSET catalog listing** — electronics storefront on ASSET app; click-and-collect; pay via UPI; rate + review.
- **Bulk WhatsApp broadcast** — targeted offers (AC service to all AC buyers before summer; iPhone launch to past iPhone buyers).
- **Loyalty program** — points + tiers (Bronze/Silver/Gold/Platinum); redeem against future purchase.
- **Customer LTV dashboard** — top 20% LTV customers; targeted offers.
- **Smart home / IoT integration** — for IoT products, auto-register serial with manufacturer's smart home platform (Samsung SmartThings, LG ThinQ, Apple HomeKit).

---

## 9. Open-source references on GitHub

### 9.1 Available open-source (but none cover the full electronics vertical)

- **ERPNext** (Frappe) — `https://github.com/frappe/erpnext` — retail + manufacturing + accounts + GST India add-on (`frappe/india_compliance`). ~50K stars. No serial/IMEI tracking, no warranty card OCR, no AMC management, no service workflow, no technician routing. Supports barcode + batch + serial (basic).
- **Odoo** (Community) — `https://github.com/odoo/odoo` — POS + inventory + CRM + manufacturing. ~38K stars. Community Edition free; Enterprise Edition €24.90/user/month. `odoo/addons/pos` has serial/lot tracking. No warranty card OCR, no AMC, no service workflow. India GST via third-party modules.
- **MixERP** — `https://github.com/mixerp/mixerp` — .NET open-source ERP. ~700 stars. Limited.
- **IDURID ERP** — `https://github.com/idurics/idurid_erp` — generic ERP. ~500 stars.
- **OpenCart / WooCommerce / Magento** — e-commerce only, no ERP.

### 9.2 Specialised warranty / AMC / service-center software on GitHub

- Most electronics-specific ERP / warranty / AMC / service-center software is **proprietary** (NimbusForte, Rapolitics, Marg Electronics, Ginesys). Open-source community has not produced a complete electronics retail ERP.
- **osTicket / Zammad / Zoho Desk** — generic helpdesk; can be adapted for service request workflow but not electronics-aware (no serial/warranty lookup, no technician routing by brand/specialty).
- **FreeScout** (`https://github.com/freescout-helpdesk/freescout`) — open-source helpdesk. ~2.5K stars.
- **GLPI** (`https://github.com/glpi-project/glpi`) — IT asset management with ticketing. Has asset serial tracking; could be adapted. ~4K stars.
- **Snipe-IT** (`https://github.com/snipe/snipe-it`) — IT asset management with serial tracking. ~11K stars. No warranty/AMC, but good serial/asset model.
- **OneBus** / **RepairShopr** — proprietary SaaS for repair shops (USA, UK).

### 9.3 Implication

MindStack AI's electronics vertical will be **the first open-architecture, WhatsApp-first, AI-native, India-specific electronics retail ERP** — there is no direct open-source clone. We can study:
- **Snipe-IT** for asset serial tracking model (`assets` table with `asset_tag`, `serial`, `assigned_to`, `status_label`).
- **GLPI** for ticketing workflow (`tickets` table with status transitions, SLA, technician assignment).
- **ERPNext** for India GST integration (`india_compliance` app for e-invoice + e-way bill + GSTR).
- **Odoo POS** for serial/lot tracking (`stock.production.lot` model).

But none of these are "WhatsApp-first", none have warranty card OCR, none have AI service routing, none have EMI calculator, none have exchange valuation via VLM, none have e-waste EPR tracking, none have brand service-center API integration.

---

## 10. Business model + Monetization

### 10.1 Pricing tiers (for electronics retailers)

| Tier | Price | Features | Target |
|---|---|---|---|
| **Starter** | ₹500/mo (₹5,400/yr) | Catalog (50 SKUs) + billing + warranty card OCR (50/mo) + warranty lookup (100/mo) + 1 technician + 1 branch | Single-shop small mobile/accessories dealer (Maya persona) |
| **Growth** | ₹1,499/mo (₹16,200/yr) | Unlimited catalog + 500 warranty cards/mo OCR + unlimited warranty lookup + 5 technicians + 3 branches + AMC + service workflow + EMI calculator + exchange valuation + extended warranty nudge + WhatsApp catalog + bulk WhatsApp (1,000/mo) | Multi-brand electronics dealer (Dinesh persona) |
| **Professional** | ₹2,999/mo (₹32,400/yr) | Everything in Growth + unlimited warranty OCR + 20 technicians + 10 branches + brand service center API + voice billing + ASSET catalog + online order intake + bulk WhatsApp (10,000/mo) + 5 user accounts | Appliance authorized dealer (Anand persona) |
| **Enterprise** | ₹9,999/mo (₹1.08 L/yr) | Everything in Professional + multi-store + custom integrations + dedicated support + on-prem option | Large chains (Vijay Sales scale) |

### 10.2 Revenue streams

| Revenue stream | Margin | Notes |
|---|---|---|
| **SaaS subscription** (Starter/Growth/Professional/Enterprise) | 80% gross margin | Core revenue |
| **Extended warranty commission** | 5-15% of warranty price | From Onsitego/GoWarranty/CoverFox partnership |
| **EMI lead generation** | 0.5-1% of loan amount | From Bajaj Finserv/HDFC/TVS Credit partner program |
| **Service call revenue** (technician dispatch fee) | ₹200-500/service | If MindStack operates technician network |
| **Brand co-op marketing** | 50% pass-through | Manufacturer-funded campaigns (Samsung, LG, Voltas) — MindStack takes 10-20% platform fee |
| **Trade-in / Exchange margin** | 10-15% of trade-in value | Resell refurbished via ASSET |
| **ASSET catalog listing** | 2-3% of sales via ASSET | Hyperlocal marketplace commission |
| **Add-ons** (Razorpay payment fees pass-through, SMS/WhatsApp at cost) | Pass-through | Standard |

### 10.3 MSME willingness to pay

- **Small multi-brand mobile shop** (Maya): ₹500/mo acceptable (1% of monthly revenue on software).
- **Multi-brand electronics dealer** (Dinesh): ₹1,500-3,000/mo acceptable (Tally Prime ₹4,500/yr TSS is the comparison).
- **Appliance authorized dealer** (Anand): ₹3,000-5,000/mo acceptable (Ginesys ₹25K-1L one-time is the comparison).
- **Large chains**: ₹10,000-50,000/mo (Retail Pro / Lightspeed $200/register/mo is the comparison).

### 10.4 5-year revenue projection (conservative)

| Year | Paying dealers | Avg revenue/dealer/yr | Total revenue |
|---|---|---|---|
| Year 1 (2026-27) | 1,000 | ₹8,000 (avg of 3 tiers) | ₹80 lakh |
| Year 2 (2027-28) | 5,000 | ₹9,000 | ₹4.5 crore |
| Year 3 (2028-29) | 15,000 | ₹10,000 | ₹15 crore |
| Year 4 (2029-30) | 30,000 | ₹11,000 | ₹33 crore |
| Year 5 (2030-31) | 50,000 | ₹12,000 | ₹60 crore |

Plus extended warranty commission + EMI lead generation + ASSET commissions = +30-50% on top.

---

## 11. 3-Phase Plan Summary

### Phase 1: Serial + Warranty + Service Core (4-6 weeks, ~5,000 LOC)
- Extend ElecProduct + ElecSale + ElecServiceRequest with serial/IMEI/batch/HSN/energy_rating/installation_status.
- Add new models: ElecSerial, ElecWarrantyCard, ElecTechnician, ElecInstallBooking, ElecExchange, ElecAmcContract, ElecServiceAssignment, ElecServiceVisit, ElecBranch, ElecEmiScheme.
- Add 14 lib files under `src/lib/elec-erp/` (serial-service, warranty-card-service, technician-service, install-service, exchange-service, amc-service, etc.).
- Add 35+ API routes under `src/app/api/v1/electronics/` (extend existing).
- Add 10 dashboard sub-tabs inside existing electronics-tab.tsx.
- 12+ test cases.

### Phase 2: After-Sales + CRM + AI (4-6 weeks, ~5,500 LOC)
- Add new models: ElecAiWarrantyCardOcr, ElecAiExchangeValuation, ElecAiEmiCalc, ElecAiServiceRouting, ElecAiProductCompare, ElecAiSubstituteRecommend, ElecWarrantyLookupLog, ElecExtWarrantyNudge, ElecAmcRenewalNudge, ElecAiVoiceBill, ElecFestivalBroadcast, ElecLoyaltyCard, ElecCustomerLtv, ElecReview, ElecServiceReviewRequest.
- Add 11 lib files (warranty-ocr-service using Z.AI VLM, exchange-valuation-service using Z.AI VLM, emi-calc-service, service-routing-service using Z.AI LLM, product-compare-service, substitute-recommend-service, ext-warranty-nudge-service, amc-renewal-nudge-service, voice-bill-service using Z.AI ASR, festival-broadcast-service using AssetPromotion, loyalty-service, ltv-service, review-service).
- Add 45 API routes.
- Add 6 dashboard sub-tabs.
- 14+ test cases.

### Phase 3: Premium + E-commerce + Integrations (6-8 weeks, ~5,500 LOC)
- Add new models: ElecEmiPartner, ElecEmiApplication, ElecExtWarrantyPartner, ElecExtWarrantySale, ElecEwasteLog, ElecEwastePickup, ElecSmartHomeRegistration, ElecInvoiceQr, ElecOnlineOrder, ElecOnlineOrderItem, ElecBrandServiceApiConfig, ElecBrandServiceRequest, ElecEnergySavingsCalc, ElecAssetListing, ElecAssetOrder, ElecBisCert, ElecBulkWaBroadcast.
- Add 13 lib files (bajaj-emi-service, hdfc-emi-service, onsitego-service, gowarranty-service, ewaste-service, smart-home-service, invoice-qr-service, online-order-service, brand-service-api-service, energy-savings-service, asset-listing-service, bis-cert-service, bulk-wa-broadcast-service).
- Add 35 API routes.
- Add 6 dashboard sub-tabs.
- 15+ test cases.

### Build order (strictly sequential)
1. **Phase 1** (Weeks 1-6): Serial + Warranty + Service Core — `bun run db:push` + 14 lib files + 35 API routes + 10 tabs + 12 test cases.
2. **Phase 2** (Weeks 7-12): After-Sales + CRM + AI — `bun run db:push` + 11 lib files + 45 API routes + 6 tabs + 14 test cases.
3. **Phase 3** (Weeks 13-20): Premium + E-commerce + Integrations — `bun run db:push` + 13 lib files + 35 API routes + 6 tabs + 15 test cases.

**Total: ~16,000 LOC, ~38 lib files, ~115 API routes, ~22 dashboard tabs, ~46 test cases, 14-20 weeks.**

---

## 12. Regulatory + Compliance notes

- **GST**: Reuse `kirana-gst.ts` — HSN/SAC, intra/inter-state split, e-invoice for B2B ≥ ₹5cr (electronics retailers crossing ₹5cr need to onboard), e-way bill for consignment ≥ ₹50K (electronics retailers regularly hit for ACs/TVs/laptops).
- **BIS CRS**: Track per-product BIS CRS certificate validity; alert before expiry (Phase 3).
- **E-waste EPR**: Track e-waste items collected from customers; auto-generate EPR report for producer partner (Phase 3). Targets 15% (2023-24), 20% (2024-25), 70% (2026).
- **BEE Star Rating**: Mandatory for ACs, refrigerators, washing machines, TVs. Display label on catalog + invoice. Energy savings calculator (Phase 3).
- **DPDP Act 2023**: Consent capture at point of sale; handle erasure requests (de-link warranty from name); 72h breach notification. Reuse existing CustomerDataRequest flow.
- **IRDAI Extended Warranty**: Choose between insurance-backed (Onsitego/GoWarranty) or service contract (dealer-direct). Use-and-File procedure (2024).
- **Consumer Protection Act 2019 + E-commerce Rules 2020**: Display seller name, address, GSTIN, contact, return/refund policy; grievance officer; no dark patterns.
- **USB-C mandate**: Inventory clearance mechanism for pre-USB-C stock (Phase 1 reorder service should flag non-USB-C mobiles as "clearance").

---

## 13. ASSET mobile app integration notes

- Electronics tenant appears on ASSET as "Local Electronics Store" (with sub-type multi_brand_retail / mobile_accessories_retail / appliance_authorized_dealer).
- Storefront auto-generated from active ElecAssetListing (Phase 3).
- Categories from ElecProduct drive the storefront navigation.
- ASSET consumer can:
  1. Browse catalog (search + filter by brand, category, price, energy rating).
  2. View detailed specs (screen, processor, RAM, energy rating, dimensions, warranty).
  3. Compare two products side-by-side.
  4. Add to cart (B2C) / request quote (B2B).
  5. Place order (creates ElecOnlineOrder → owner notified).
  6. Pay via UPI (Razorpay/Cashfree) — supports EMI options.
  7. Track order (real-time status via WebSocket).
  8. Rate + review after delivery.
  9. Book installation slot (if applicable — large appliances).
  10. Request exchange (upload old product photo → AI valuation).
  11. Scan invoice QR → digital warranty card + service history + extended warranty offer.
  12. Raise service request (chatbot-driven).
- Electronics owner can:
  1. Broadcast promotions / new product launches / festival offers via existing AssetPromotion system (free for followers, paid for non-followers).
  2. Respond to consumer reviews.
  3. View storefront analytics (views, clicks, add-to-carts, orders, conversion rate).

---

## 14. End of PRD v1.

**Total estimated LOC: ~16,000 across 3 phases. ~38 lib files. ~115 API routes. ~22 dashboard tabs. ~46 test cases. ~14-20 weeks of effort.**

**Next action:** Run the master implementation prompt (`MASTER-PROMPT-v1.md`) — paste each phase into a fresh MindStack AI coding session. Build strictly in order: Phase 1 → Phase 2 → Phase 3. Each phase is independently shippable but builds on the previous one's models + APIs.

> **END OF ELECTRONICS-ERP-PRD-2026 v1.**
