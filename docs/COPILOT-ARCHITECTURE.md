# MindStack AI — Unified Central AI Copilot Architecture

> Audited against `src/lib/copilot/*`, `src/lib/ai-employee/*`, `src/lib/r*-*/*`, `prisma/schema.prisma`, `scripts/*`, and `mini-services/copilot-*`.

---

## 1. Current State vs. Target Central Copilot Architecture

### 1.1 Existing Foundation (`src/lib/copilot/`)
The repository already contains an enterprise Copilot core (`Phase E1–E7`):
- **Execution Loop (`src/lib/copilot/agent-loop.ts`)**: `runAgentLoop()` implements an S0–S9 state machine (Session → Budget & Context → Plan → Validate Edges → Confirmation Gate → Execute → Reflect → Escalate).
- **Planner (`src/lib/copilot/planner.ts`)**: Calls `createChatWithRetry` (`src/lib/ai.ts`) with OpenAI-compatible tool schemas from `getToolsForIndustry()` and `validatePlan()` against `CopilotCapabilityEdge`.
- **Capability & Tool Registry (`src/lib/copilot/tool-catalogue.ts`, `tool-executor.ts`, `tool-handlers.ts`, `prisma/schema.prisma`)**:
  - `CopilotTool` + `TenantToolOverride` + `CopilotCapabilityEdge` stored in SQLite via Prisma.
  - **56** wired `service:*` / `frontend:navigate` handlers (`tool-handlers.ts`), plus legacy read/order tools (`src/lib/tool-registry.ts`), 2 terminal tools (`finish`, `ask_user`), and auto-discovered `api/*` stubs (`scripts/generate-capability-map.ts`).
- **Guardrails & Safety (`src/lib/copilot/loop-guard.ts`, `tool-executor.ts`)**:
  - `LoopGuard` enforces `MAX_ITERATIONS = 8`, `stateHash` & `(toolSlug, argsHash)` loop dedup, `looksRepetitive()`, and `MAX_ASK_USER_IN_A_ROW = 3` → handoff `Ticket`.
  - `executeCopilotTool()` enforces CSV `rbacRoles`, structural JSON-schema `validateInput()`, and writes `CopilotAgentTurn` telemetry.
  - S4 creates `CopilotPendingApproval` (5-min expiry) for destructive/confirm-required actions or `"approve"` autonomy policies.
- **Memory & Context (`src/lib/copilot/context-builder.ts`, `self-learning.ts`)**:
  - `buildCopilotSystemContext()` combines `Tenant` profile, top-12 RAG tool docs (`VectorIndex` `_copilot`), `CopilotTenantSkillMemory`, `OwnerDirective`, `AIPersonaOverride`, and last 5 `CopilotAgentTurn` rows, with PII redaction (`redactPii`).
  - `self-learning.ts` extracts thumbs-down `AICopilotMessage` rows into `CopilotLearningPair` and appends `AVOID` rules into `TenantToolOverride.customExamples`.
- **Realtime & Browser Fallback (`mini-services/copilot-realtime`, `copilot-browser`)**:
  - Socket.IO on port `3006` (`copilot:navigate` implemented); Playwright computer-use stub on port `3007`.

---

## 2. Critical Architectural Gaps Identified in Audit

1. **Fragmented AI Systems (Not Yet One Unified Copilot)**:
   - **Customer/Owner/Role split**: `POST /api/v1/ai-copilot/multimodal` still calls legacy `processOwnerCommand()` (`src/lib/ai-agent.ts`). `R7ChatPanel` posts to `/api/v1/r7/message`. Dedicated cron pipelines (`r4-*`, `r5-*`, `r6-*`, `r7-*`) bypass `runEmployeeTick` / `runAgentLoop` completely. `runRoleForTenant()` (`src/lib/ai-employee-scheduler.ts`) still invokes legacy `runAgentTick()`.
   - **Approval split**: `CopilotPendingApproval` is only rendered inside `ai-copilot-tab.tsx`, while `ApprovalsTab` only renders `AiActionProposal`. `POST /api/v1/ops/ai-employee/approvals` marks proposals `"approved"` without executing them.
   - **Role drift**: Stale UI/comment mappings for `R3/R4/R5` exist in `ai-employee-tab.tsx` and `ai-employee-agent-loop.ts` vs. canonical `R4 = Inventory Manager`, `R5 = Marketer` in `src/lib/plans.ts` and `src/lib/ai-employee/configs.ts`.

2. **Missing Global Entry Points & Workspace Context Awareness**:
   - No global Copilot drawer, floating button, `Cmd+K` command palette, or contextual module launcher exists outside Tab #1 (`ai_copilot`).
   - `Planner` does not receive active frontend context (`currentWorkspace`, `currentVertical`, `currentModule`, `selectedRecordId`, `activeFilters`), so questions like *"Which products need restocking?"* lack automatic module scoping.

3. **Capability Registry & Vertical Tool Blind Spots**:
   - **R4 tools missing**: All 11 tools listed in `AI_EMPLOYEE_CONFIGS.R4` (`inventory.*`, `purchase_order.*`, `grn.create`, `supplier.*`, `stock.adjust`, `forecast.demand`) are missing from `seed-capability-map.ts` and `tool-handlers.ts`.
   - **Coaching tools broken**: `prisma/seed-coaching-tools-phase1..4.ts` seed `vertical: "Coaching"` (capital `C`) while `Tenant.businessType` is `"coaching"`, and 15 of 18 `handlerRef`s are unregistered.
   - **Missing vertical & cross-vertical ERP tools**: `restaurant`, `kirana`/`retail`, `pharmacy`/`clinic`, `electronics`, `crm` (leads/deals/pipeline), `finance` (P&L, cash flow, AP/AR, expenses, GST), `hr` (attendance, leaves, payroll, shifts), `manufacturing` (BOM, work orders, QC), `support` (tickets, SLA), and `projects` (projects, tasks, milestones) lack standardized `CopilotTool` handlers.
   - **Verification & Replanning**: `reflector.ts` does not evaluate `CopilotTool.successCheck` or read back mutated DB records to verify writes; `replan` currently skips failed steps instead of re-invoking `plan()`. Approval resume (`/api/v1/copilot/approvals/[id]/approve`) bypasses `LoopGuard`, `reflect()`, and `extractDurableFacts()`.

4. **Memory, Retention & User Controls**:
   - `extractDurableFacts()` only handles 5 hardcoded tool slugs.
   - No UI or CRUD APIs exist to inspect, edit, or delete `CopilotTenantSkillMemory`, `TenantToolOverride`, `CopilotLearningPair`, or `CopilotTenantBudget`.
   - `AiEmployeeDetailPage` saves Owner Directives only in React state instead of `/api/v1/ai-copilot/directives`.
   - Memory lacks explicit provenance (`sourceTurnId`, `confidence`, `verified`), `expiresAt` retention policies, and module-scoped/cross-user memory layering.
   - Note on database engine: Master Prompt §9 references PostgreSQL, whereas the repository runs on **SQLite** (`prisma/schema.prisma` `provider = "sqlite"`, `db/custom.db`, 480 models) + `VectorIndex` + `mini-services/ml-inference`. Structured memory tables will live in Prisma (SQLite now, portable to PostgreSQL when migrated) with strict `tenantId` isolation.

---

## 3. Target Unified Central Copilot Architecture

```
Global UI Entry Points (Cmd+K Palette | Persistent Slide-over Drawer | Contextual "Ask Copilot" Chips | AI Command Center Tab)
        │  passes { tenantId, userId, role, workspace, module, selectedRecordId, conversationId }
        ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    CENTRAL COPILOT ORCHESTRATOR                         │
│                                                                         │
│  1. Context Manager ──► User + Role + Permissions + Active Workspace    │
│                     ──► Central Memory (Conversation, User Prefs,       │
│                         Org Memory, Module Context, Provenance/TTL)     │
│  2. Intent & Plan   ──► Capability Discovery (VectorIndex + Registry)   │
│                     ──► Dependency Validation + Risk Classification     │
│  3. Authorize Gate  ──► RBAC Check + UserScope + Autonomy Policy        │
│                     ──► Read-only (auto) vs Low-risk vs Sensitive (S4)  │
│  4. Execute Engine  ──► LoopGuard + ToolExecutor + Idempotency Key      │
│                     ──► Unified Handler Dispatch (service:domain/act)   │
│  5. Verify Engine   ──► Read-back DB Verification + successCheck Eval   │
│                     ──► Real Re-plan on Recoverable Error               │
│  6. Audit & Report  ──► CopilotAgentTurn + AiActionLog + Realtime Emit  │
│                     ──► Structured Report + Deep-links to Records       │
└──────────────────────────────────┬──────────────────────────────────────┘
                                   │
   ┌───────────────┬───────────────┼───────────────┬───────────────┐
   ▼               ▼               ▼               ▼               ▼
Retail/Kirana   Restaurant     Inventory/SC   Manufacturing    Sales/CRM
Marketing       Finance/GST    HR/Workforce   Support/SLA      Projects/Ops
```

### 3.1 Standardized Capability Contract
Every registered tool in `CopilotTool` + `tool-handlers.ts` must enforce:
- `slug` (`<domain>.<action>`, e.g. `inventory.get_stock`, `finance.get_profit_loss`), `vertical`, `module`
- `inputSchema` & `outputSchema` (JSON Schema validated at execution)
- `rbacRoles`, `riskLevel` (`"low" | "medium" | "high" | "critical"`), `accessMode` (`"read" | "write_reversible" | "write_sensitive"`), `requiresConfirmation`
- `idempotent` support (`idempotencyKey` on writes) & `successCheck` / **read-back verifier**
- `verifyHandler` (or declarative read-back query) so Step 5 (`Verify`) confirms actual DB state before Step 6 (`Report`).

### 3.2 Cross-Vertical Intelligence Layer
Built as first-class read/analysis tools that join real Prisma tables across modules:
1. **Sales + Inventory**: High-velocity items (`Invoice` / `RestOrder` / `MarketplaceOrder`) vs. low stock (`InventoryItem` / `RestInventory` / `MedBatch`).
2. **Marketing + Sales**: `CampaignSequence` / `Broadcast` / `AssetPromotion` spend & sends vs. attributed order revenue.
3. **Finance + Operations**: `Expense` + `PurchaseOrder` + `RestWastageLog` vs. gross margin / P&L (`UniversalInvoice`, `JournalEntry`).
4. **HR + Operations**: `StaffSchedule` / `SalonAttendance` / `MsmeTimesheet` / `CoachLeaveRequest` vs. open `MsmeWorkOrder` / `ClinicAppointment` / `RestOrder` load.
5. **Restaurant + Inventory**: `RestReservation` / `RestOrder` demand vs. `RestInventory` ingredient par levels & expiry.
6. **CRM + Support**: Open/repeated `Ticket` / `Grievance` customers matched with open `CrmLead` / `CrmBooking` / high-LTV `Customer` records.
7. **Manufacturing + Procurement**: `MsmeWorkOrder` + `MsmeBom` component requirements vs. raw material `InventoryItem` + open `PurchaseOrder` ETAs.
8. **Finance + Marketing**: True campaign ROI (`attributedRevenue - campaignCost - adSpend`).
