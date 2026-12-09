short mein bata kya kya kaam kiya
# MindStack AI — Module Inventory

> Complete inventory of existing frontend workspaces, backend services, API namespaces, integrations, RBAC, and scheduled workflows observed in the repository.

---

## 1. Platform Entry Points & Navigation (`src/app/` & `src/components/dashboard/`)

### 1.1 Main Tenant Dashboard (`src/components/dashboard/dashboard-view.tsx`)
Active sidebar built by `getNavItems(businessType, activeAiRoles)`:
1. **`ai_copilot`** — *AI Command Center* (`AiCommandCenterTab` → `AICopilotTab`, `ApprovalsTab`, `AiEmployeeTab`)
2. **`industry_ops`** — Dynamic vertical label (`IndustryOpsTab` → `Template1RetailOps` / `Template2FoodOps` / `Template3AppointmentOps` / `Template4D2cOps`)
3. **`asset`** — *ASSET Hub* (`AssetTab`, `AssetPromoteView`)
4. **`conversations`** — *Unified Inbox* (`InboxTab`)
5. **`customers_loyalty`** — *Customers & Loyalty* (`CustomerLoyaltyTab`)
6. **`channels`** — *Channels & Leads* (`ChannelsTab`)
7. **`finance_gst`** — *Finance & GST* (`FinanceGstTab`)
8. **Dynamic `ai_employee_<roleId>`** — Dedicated workspace (`AiEmployeeDetailPage`) per enabled AI Employee role.

Additional routed/legacy tabs still rendered inside `DashboardView` when selected directly:
- `overview`, `knowledge-base`, `chatbot-config`, `embed-share`, `billing-settings`, `admin` (owner-only), `team` (owner-only), `automation`, `analytics`, plus direct legacy vertical tabs (`restaurant`, `medical_store`, `electronics`, `salon`, `real_estate`, `auto_service`, `travel`, `agency`, `msme`, `services`, `coaching`, `kirana`, `retail`).

### 1.2 Other App Surfaces
- **Platform Admin Console (`src/app/admin/`)**: 25+ pages backed by `/api/v1/admin/*` and `AdminLayout` (`src/app/admin/layout.tsx`). Covers tenants, team & RBAC, support tickets, billing, onboarding, compliance, AI employees, Copilot tools, ASSET promos, feature flags, analytics, integrations, reports, incidents, white-label, KB, API keys, refund policies, marketplace/B2B orders, grievances, and audit logs.
- **ASSET Public Storefront (`src/app/asset/[slug]/`)**: Public consumer catalog, cart, checkout, and storefront AI chat (`storefront-ai-chat.tsx`).
- **Website Embed Widget (`src/app/widget/embed.js/route.ts`)**: Shadow DOM chat widget hitting `/api/v1/widget/config` and `/api/v1/query`.
- **Compliance Pages**: `src/app/customer-data-request/page.tsx`, `src/app/terms/page.tsx`.

---

## 2. Functional Modules Inventory (Cross-Vertical + Core)

### 2.1 Core Platform, Auth & RBAC
- **Tenant Auth (`src/lib/auth.ts`, `src/lib/api-helpers.ts`, `src/lib/firebase-auth-service.ts`)**:
  - Salted SHA-256 passwords, 7-day signed JWT (`ms_token` cookie / Bearer), instant session revocation via `User.tokensInvalidAt`, Firebase JWKS verification, 2-step onboarding (`profileComplete`).
  - Read-only/write-controlled admin impersonation (`impersonatedBy`, `writeMode`).
- **Teammate Scoping (`src/lib/scope-helpers.ts`, `src/lib/team-service.ts`)**:
  - `UserScope`: `allowedChannelIds`, `allowedLabelIds`, `maskPhoneNumbers`, `canSendReplies`, `canManageTeam`, `canUseBulkActions`.
- **Developer API Keys (`src/lib/api-key-service.ts`, `src/lib/dev-access.ts`, `/api/v1/dev/*`)**:
  - Scoped `X-API-Key` auth (`hasScope`) and rate limiting (`checkApiRateLimit`).
- **Platform Admin RBAC (`src/lib/admin/rbac-service.ts`, `src/lib/admin/auth-service.ts`)**:
  - 7 roles × 26 `SECTIONS` (`"read" | "write" | "none"`), TOTP 2FA, `AdminUser.scope` (`allowedSections`, `allowedVerticals`, `maskedPII`, `ipAllowlist`).
- **Billing, Plans & Usage (`src/lib/plans.ts`, `src/lib/usage-service-v2.ts`, `src/lib/usage-tracker.ts`, `src/lib/add-on-billing-service.ts`, `src/lib/trial-service.ts`)**:
  - `PLANS`, `BUNDLES`, `AI_EMPLOYEE_TIERS`, `USAGE_ADDONS`, Razorpay subscriptions & overage billing.

### 2.2 Omnichannel Inbox, RAG & Customer Engagement
- **Knowledge Base & RAG (`src/lib/kb-service.ts`, `src/lib/embeddings.ts`, `src/lib/reranker.ts`, `src/lib/retrieval.ts`, `src/lib/vector-store.ts`, `src/lib/semantic-cache.ts`, `src/lib/document-extraction.ts`)**:
  - Folder-organized documents (`KnowledgeFolder`, `KnowledgeDocument`, `DocumentChunk`), vector indexing (`VectorIndex`), offloaded ML inference via `mini-services/ml-inference` (port `3005`) with in-process fallback.
- **Unified Inbox (`src/lib/inbox-service.ts`, `src/lib/inbox-event-bus.ts`, `/api/v1/inbox/*`)**:
  - Multi-channel conversations (`Conversation`, `Message`), labels, private notes, read tracking, SSE stream (`/api/v1/inbox/stream`), contact deduplication/merge.
- **Channels (`src/lib/channel-service.ts`, `whatsapp-service.ts`, `whatsapp-business-service.ts`, `whatsapp-flows.ts`, `instagram-service.ts`, `sms-service.ts`, `push-service.ts`)**:
  - Meta WhatsApp Cloud API (`v20.0`), per-tenant WABA, WhatsApp Flows, Instagram OAuth/DMs, MSG91 SMS, Web Push.
- **Tickets & Grievances (`src/lib/ticket-service.ts`, `src/lib/grievance-service.ts`, `src/lib/ai-grievance-triage-service.ts`, `/api/v1/tickets/*`)**:
  - Ticket creation from messages/reactions, duplicate detection, bulk close, stale/unassigned queries, DPDP grievance officer workflow.
- **Marketing, Broadcasts & Automation (`src/lib/broadcast-service-v2.ts`, `src/lib/campaign-engine.ts`, `src/lib/segmentation-engine.ts`, `src/lib/automation-engine.ts`, `src/lib/safe-send-service.ts`, `src/lib/reminder-engine.ts`)**:
  - Dynamic customer segments, multi-step drip campaigns, opt-out & safe-send rate/health checks, rule-based automation triggers & logs.

### 2.3 Commerce, Orders, Delivery & Finance
- **Cart, Checkout & Orders (`src/lib/cart-service.ts`, `src/lib/checkout-service.ts`, `src/lib/order-service.ts`, `src/lib/b2b-order-service.ts`, `src/lib/abandoned-cart-service.ts`, `src/lib/returns-refunds-service.ts`, `src/lib/cod-otp-service.ts`)**:
  - Multi-channel cart/checkout, COD OTP verification, returns/refunds, B2B orders, abandoned cart recovery.
- **ASSET Marketplace & Promotions (`src/lib/asset-promotion-service.ts`, `src/lib/asset-consumer-ai.ts`, `src/lib/cross-vertical-intelligence-service.ts`, `src/lib/settlement-service.ts`)**:
  - Storefront publishing, consumer AI shopping assistant, paid promotion wallet & A/B variants, settlements.
- **Delivery & ONDC (`src/lib/delivery-tracker.ts`, `src/lib/porter-service.ts`, `src/lib/ondc-seller-np-service.ts`, `mini-services/delivery-realtime/index.ts`)**:
  - Porter quotes/dispatch/tracking + Socket.IO real-time updates (port `3004`), ONDC seller NP protocol.
- **Finance, GST & E-Invoice (`src/lib/invoice-engine.ts`, `src/lib/invoice-pdf.ts`, `src/lib/e-invoice-service.ts`, `src/lib/gst-config.ts`, `src/lib/place-of-supply-service.ts`, `src/lib/kirana-accounting.ts`)**:
  - Universal GST invoices + PDF generation, NIC IRN/QR e-invoicing, state place-of-supply rules, Chart of Accounts, Journal Entries, Expenses, Cash/Bank reconciliation, Financial Periods.

### 2.4 Integrations & POS Connectors
- **POS (`src/lib/pos-connectors.ts`, `src/lib/pos-fixtures.ts`, `/api/v1/pos/*`)**: Tally, Vyapar, Petpooja, Marg (CSV/JSON fixture & inline-payload sync).
- **Spreadsheet & Data Connectors (`src/lib/integrations/registry.ts`, `excel-connector.ts`, `google-sheets-connector.ts`, `credential-vault.ts`, `sync-engine.ts`)**: Excel upload + Google Sheets OAuth2; Tally/Zoho/Vyapar listed in registry with `available: false`.
- **External Connectors & Webhooks (`src/lib/connector-service.ts`, `src/lib/webhook-service.ts`)**: Outbound webhook delivery logs, Razorpay OAuth (`razorpay-oauth.ts`), GS1 India DataKart (`gs1-india-client.ts`).

---

## 3. Standalone Vertical Modules (`src/lib/` + `src/app/api/v1/`)

- **Kirana / Retail (`src/lib/kirana/*`, `src/lib/kirana-*.ts`)**: Barcode/GS1 lookup, Gemini/VLM bill scanning (`kirana-bill-vision.ts`), voice input, stock ledger, POs, GRNs, purchase returns, quality inspections, supplier ledger, khata customer credit, demand forecasting, UPI links, offline queue.
- **Restaurant ERP (`src/lib/restaurant-erp/*`)**: Cuisine templates, multi-brand/branch, floor plan & tables, KDS tickets, recipe BOM deduction, wastage logs, vendor POs/GRNs, aggregator reconciliation, staff tips/shifts, compliance licenses, reservations & waitlist.
- **Pharmacy ERP (`src/lib/pharmacy-erp/*`) & Clinic (`src/lib/clinic/*`)**: Batch/expiry tracking, Schedule H/H1/X register, drug interactions & allergies, chronic refills, FHIR R4 bundle parser, ABDM/ABHA link, cold-chain logs, insurance claims, doctor schedules/leaves, room/equipment/slot booking, Jitsi telemedicine, clinic Socket.IO realtime (port `3030`).
- **Electronics ERP (`src/lib/elec-erp/*`)**: Serial/IMEI tracking, warranty cards & OCR, extended warranty partners (GoWarranty/Onsitego), Bajaj/HDFC EMI schemes, AMC contracts, technician dispatch & service visits, exchange valuation, e-waste & BIS certs.
- **Salon (`src/lib/salon-*.ts`)**: Services, stylists, availability & slot holds, walk-in queue, waitlist, memberships, packages, gift vouchers, staff attendance/leaves/commissions, consultation forms, cash reconciliation.
- **Real Estate CRM (`src/lib/real-estate-*.ts`)**: Projects/units, pipelines/stages, site visits, cost sheets, bookings, payment plans, demand letters, EMIs, brokers/commissions, leases, handovers/punch lists, RERA quarterly updates, AI property match/valuation.
- **Coaching ERP (`src/lib/coaching-erp/*`)**: Batches, students, admissions, fee records, attendance, exams/questions/DPPs/mock tests/attempts, report cards, leaderboards, scholarships, faculty payroll/substitutions, timetables, branches/royalties, AI paper/doubt/analysis, parent OTP portal, video/live classes, white-label domains.
- **MSME ERP (`src/lib/msme-erp/*`)**: Activity classification, Udyam profile, branches, product variants/price lists, BOMs, work orders, shop-floor entries, job-work orders/returns, projects/milestones/timesheets, payroll/PF-ESI, TDS challans/returns, Samadhaan filing, cash-flow forecasting, Mudra/scheme eligibility.
- **Auto Service (`src/lib/auto-erp/*`)**: Vehicles, bays, technicians, job cards, estimates, spare parts, service packages, maintenance reminders, customer portal.

---

## 4. Module Maturity & Cross-Cutting Gaps

1. **Template vs. Deep Vertical UI Disconnect**: `DashboardView` defaults `industry_ops` to 4 generic templates (`template_1`..`template_4`), leaving deep vertical components (e.g., `msme-tab.tsx`, `electronics-tab.tsx`, `crm-tab.tsx`, `coaching-tab.tsx`, `restaurant-tab.tsx`) unreachable from the primary 5-item sidebar unless navigated programmatically or via legacy tab state.
2. **Incomplete Cross-Vertical Core Modules (from Master Prompt §3)**:
   - **Manufacturing**: `MsmeBom` / `MsmeWorkOrder` / `MsmeShopFloorEntry` exist, but Machine/Equipment registry, Maintenance Schedules, Production Scheduling calendar, and formal Work-Order QC are missing.
   - **Generic Sales & CRM**: `Crm*` is Real-Estate-specific; non-real-estate verticals lack a generic B2B Deal Pipeline, Quotation builder, and Email/Call activity timeline.
   - **HR & Workforce**: Attendance/Leave/Payroll models are fragmented across `Salon*`, `Rest*`, `Coach*`, and `Msme*` with no shared recruitment, onboarding, appraisal, or cross-vertical shift/leave/payroll workspace.
   - **Finance & Accounting**: `ChartOfAccounts`, `JournalEntry`, `Expense`, `BankAccount` exist in schema and `kirana/*` APIs, but lack a unified Finance workspace for AP/AR aging, bank statement matching, Balance Sheet, budgets, and cost centers.
   - **Customer Support**: `Ticket` lacks a formal SLA rule/timer engine and automated breach escalation.
   - **Projects & Internal Ops**: `MsmeProject` / `Task` lack a cross-vertical workspace with milestones, timeline, resource allocation, and approval flows.
   - **Multi-Warehouse Inventory**: `StockMovement` and `MsmeBranch` exist separately; generic multi-warehouse stock transfers and batch/serial tracking outside Pharmacy/Electronics are absent.
3. **Copilot Wiring Gap**: Of **1,659** API route files, only **56** handlers are wired in `src/lib/copilot/tool-handlers.ts`; the remaining vertical/finance/inventory/CRM/HR/support APIs exist either only as legacy customer tools or un-wired `api/*` stub rows.
