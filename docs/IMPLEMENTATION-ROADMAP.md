# MindStack AI — Implementation Roadmap

> Phased execution plan grounded in the existing repository architecture. Preserves all existing verticals, APIs, and Prisma models while completing missing operational modules and unifying everything under the Central AI Copilot.

---

## Phase 1 — Stabilize & Repair Existing Copilot Core (Foundation)
**Goal:** Fix broken wiring, verification, and UI drift in the existing Copilot before expanding tools.
1. **Tool Seeding & Handler Fixes:**
   - Fix `vertical: "Coaching"` → `"coaching"` casing in `prisma/seed-coaching-tools-phase1..4.ts` and register the 15 missing coaching `handlerRef`s in `src/lib/copilot/tool-handlers.ts`.
   - Seed `salon.list_upcoming_appointments` in `scripts/seed-capability-map.ts`.
   - Seed & implement all 11 `AI_EMPLOYEE_CONFIGS.R4` inventory/PO/GRN/supplier/forecast tools.
2. **Plan-Act-Verify & Approval Safety Fixes:**
   - Wire `successCheck` evaluation + DB read-back verification into `src/lib/copilot/reflector.ts` and `agent-loop.ts`.
   - Fix `replan` in `agent-loop.ts` to genuinely re-plan with failure context rather than skipping failed steps.
   - Route `/api/v1/copilot/approvals/[id]/approve` through `LoopGuard`, `reflect()`, `extractDurableFacts()`, and idempotency checks, and emit `copilot:approval:new` / `copilot:approval:resolved` via `copilot-realtime-client.ts`.
   - Route `/api/v1/ai-copilot/multimodal` and `runRoleForTenant()` (`ai-employee-scheduler.ts`) through `runAgentLoop()` / `runEmployeeTick()`.
   - Fix `/api/v1/ops/ai-employee/approvals` so approving executes or delegates to `approveProposal` + `executeProposal`, and unify `CopilotPendingApproval` + `AiActionProposal` visibility in `ApprovalsTab`.
   - Fix `AiEmployeeDetailPage` Owner Directives persistence to `/api/v1/ai-copilot/directives` and align stale R3/R4/R5 labels/icons in `ai-employee-tab.tsx`.

## Phase 2 — Global Central Copilot UI, Context Injection & Central Memory
**Goal:** Make ONE Central Copilot available everywhere in the platform with persistent context and controllable memory.
1. **Global Copilot Launcher & Workspace Context (`src/components/dashboard/`):**
   - Add a persistent global Copilot drawer + `Cmd+K` / `Ctrl+K` command bar + floating launcher + contextual "Ask Copilot" entry points across all workspaces and templates.
   - Pass structured frontend context (`workspace`, `vertical`, `module`, `recordId`, `recordType`) into `POST /api/v1/ai-copilot`.
   - Enable `followUpSuggestions` click-to-send in `ai-copilot-tab.tsx` and wire voice input to `/api/v1/query/voice`.
2. **Central Memory System & User Controls:**
   - Extend `CopilotTenantSkillMemory` (or add structured memory fields: `layer`, `module`, `provenanceTurnId`, `confidence`, `expiresAt`, `verified`) with strict `tenantId` + role isolation.
   - Generalize `extractDurableFacts()` beyond 5 slugs and expose full CRUD APIs (`/api/v1/ai-copilot/memory`, `/api/v1/ai-copilot/budget`) + a Memory & Learning Controls panel in the Copilot Settings UI.
3. **Standardized Capability Registry Metadata:**
   - Extend `CopilotTool` metadata (`module`, `riskLevel`, `accessMode`, `outputSchema`, `verifyRef`) and run `generate-feature-docs.ts` so every new tool is RAG-discoverable.

## Phase 3 — Complete Cross-Vertical & Department Modules (Backend + Workspaces)
**Goal:** Fill missing operational modules across the 10 Business OS domains without breaking existing vertical workspaces.
1. **Workspace Access & Industry Navigation:**
   - Surface department/module sub-navigation cleanly inside `DashboardView` / `IndustryOpsTab` so deep vertical modules (Restaurant, Pharmacy/Clinic, Electronics, Salon, Real Estate, Coaching, MSME, Auto, Kirana) and shared OS departments (Inventory/SC, Sales/CRM, Marketing, Finance, HR, Support, Projects) are directly usable with real CRUD, search, filter, sort, pagination, and audit logs.
2. **Complete Core Operational Modules (Prisma + APIs + UI):**
   - **Inventory & Supply Chain:** Multi-warehouse / location stock & transfer workflow (`Warehouse`, `StockTransfer`) unified with `InventoryItem`, `PurchaseOrder`, `GoodsReceivedNote`, `StockMovement`, batch/serial tracking, and stock valuation.
   - **Manufacturing & Operations:** Add machine/equipment registry, maintenance schedules, production schedule view, and work-order QC checks connected to `MsmeBom`, `MsmeWorkOrder`, `MsmeShopFloorEntry`.
   - **Sales & CRM (Universal + Real Estate):** Generalize pipeline/deals/quotations/order-conversion/activity timeline for all verticals alongside existing Real Estate `Crm*` modules.
   - **Finance & Accounting:** Build unified `FinanceGstTab` sub-modules for Chart of Accounts, General Ledger, AP/AR aging, Bank Reconciliation, P&L, Balance Sheet, Budgets, and Cost Centers backed by `ChartOfAccounts`, `JournalEntry`, `Expense`, `BankAccount`, `UniversalInvoice`, `Bill`.
   - **HR & Workforce:** Add unified employee directory, recruitment/onboarding, attendance, leave requests/approvals, shift scheduling, appraisals, and payroll summary bridging existing vertical staff models (`Salon*`, `RestStaffShift`, `CoachPayroll`, `MsmePayrollRun`).
   - **Customer Support & SLA:** Add SLA policy configuration, breach tracking, escalation queues, and CSAT analytics on top of `Ticket` + `Inbox`.
   - **Projects & Internal Ops:** Build cross-vertical Project, Milestone, Task, Resource Allocation, and Approval workflow module extending `MsmeProject` + `Task`.
   - **Marketing & Growth:** Unify campaign calendar, content drafts, SEO/competitor tracking, lead attribution, and ROI reporting.

## Phase 4 — Full Vertical & Cross-Vertical Copilot Tool Wiring + Verification
**Goal:** Give the Central Copilot real read/analyze/write/verify capabilities across all 10 domains and cross-vertical workflows.
1. **Domain Tool Suites (`service:<domain>/*`):**
   - `retail.*` / `kirana.*` (POS sales, khata balances, expenses, returns, demand forecast)
   - `restaurant.*` (live orders/KOT, table/reservation status, menu/recipe food cost, wastage, aggregator recon)
   - `inventory.*` (warehouse stock, transfers, POs, GRNs, reorder plans, valuation)
   - `manufacturing.*` (work orders, delayed orders, BOM availability, QC status, machine maintenance)
   - `crm.*` (pipeline, stale leads >7d, deals, quotations, follow-up lists, retention)
   - `marketing.*` (campaign ROI, attribution, content calendar, competitor pricing)
   - `finance.*` (revenue comparison, product profitability, P&L, cash flow, AP/AR, GST/TDS summary)
   - `hr.*` (attendance, pending leaves, shift coverage, payroll preview)
   - `support.*` (open/stale/breached tickets, customer history, grievance triage)
   - `projects.*` (projects, tasks, overdue milestones, resource load)
2. **Cross-Vertical Intelligence Tools:**
   - Implement composite read/analysis tools for the 8 cross-vertical scenarios (Sales+Inventory, Marketing+Sales, Finance+Ops, HR+Ops, Restaurant+Inventory, CRM+Support, Manufacturing+Procurement, Finance+Marketing).
3. **End-to-End Verification & Eval Suite:**
   - Expand `scripts/run-copilot-evals.ts` and `tests/copilot-golden/` to test Plan→Authorize→Execute→Verify→Report across all domains, RBAC enforcement, S4 confirmation gates, and tenant isolation.
