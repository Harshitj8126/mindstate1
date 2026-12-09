# ADMIN-PANEL — PHASE 3 — AI EMPLOYEE + COPILOT + ASSET + FEATURE FLAGS — IMPLEMENTATION PROMPT

> **Self-contained implementation prompt for Phase 3 of the MindStack AI Admin Panel.**
> **Phase 3 builds the AI governance layer: AI Employee admin + Copilot tool catalogue admin + ASSET promo compliance + feature flag management.**
> **Estimated LOC: ~6,000. Estimated effort: 5-7 weeks.**
> **Phase 3 MUST start AFTER Phase 2 completes — it depends on the auth + RBAC + audit-log + impersonation foundation.**

---

## MISSION

Implement Phase 3 of the MindStack AI Admin Panel PRD (`/home/z/my-project/backups/ADMIN-PANEL-20261012/PRD-v1.md` §5 Phase 3). Build: AI Employee admin (list + ROI + config overrides + tick monitor + learning loop health + budget + supervisor logs), Copilot tool catalogue admin (list + enable/disable + examples + description + health + edges + per-tenant overrides), ASSET promo review queue (approve/reject + compliance + trusted-tenant + suspension + reports), and feature flag management (CRUD + per-tenant + per-plan + per-vertical + gradual rollout + A/B + kill switch + audit).

After Phase 3, the engineering + compliance teams can govern the entire AI layer of the platform — AI Employees, Copilot tools, ASSET promotions, and feature flags — from the admin console.

---

## CONTEXT — Files to read FIRST (mandatory)

1. **`/home/z/my-project/worklog.md`** — read the last 200 lines, especially `ADMIN-PANEL-PHASE2-IMPL-20261012`. Understand:
   - The 5 Phase 2 lib files created (`support-ticket-service.ts`, `billing-service.ts`, `onboarding-service.ts`, `compliance-service.ts`, `impersonation-service.ts`)
   - The 32 Phase 2 API routes + 9 UI pages
   - The 5 Phase 2 test files (all passing)
   - The cron jobs added (SLA, dunning, retention, CSAT)

2. **`/home/z/my-project/backups/ADMIN-PANEL-20261012/PRD-v1.md`** — read:
   - §3.6 AI Employee Management (7 features + acceptance criteria)
   - §3.7 Copilot Tool Catalogue Management (6 features + acceptance criteria)
   - §3.8 ASSET Promotion Review Queue (7 features + acceptance criteria)
   - §3.9 Feature Flag Management (6 features + acceptance criteria)
   - §4.2 API routes (Phase 3 routes: AI Employees 6, Copilot tools 7, ASSET 5, Feature flags 6)
   - §4.3 Lib files (Phase 3 lib files: ai-employee-admin-service, copilot-tool-admin-service, asset-promo-admin-service, feature-flag-service)
   - §4.4 UI — admin route group (Phase 3 pages: ai-employees list, ai-employee detail, copilot-tools list, copilot-tool detail, asset-promos list, asset-promo detail, feature-flags list, feature-flag detail)

3. **`/home/z/my-project/backups/ADMIN-PANEL-20261012/INVENTORY.md`** — read:
   - §1.6 Coaching vertical Copilot tool count (1,652 total — 752 cross-vertical + 900 vertical-specific)
   - §3.3 Admin-relevant Prisma models (`CopilotTool`, `TenantToolOverride`, `CopilotLearningPair`, `CopilotTenantBudget`, `CopilotTenantSkillMemory`, `CopilotCapabilityEdge`, `AiActionProposal`, `AiActionLog`, `FeatureFlag`, `AiEmployeeRoleConfig`)
   - §8 AI Employee role × vertical matrix (R1-R7)

4. **`/home/z/my-project/backups/ADMIN-PANEL-20261012/RESEARCH.md`** — read:
   - §1.1 Stripe Dashboard + Connect (restricted keys for autonomous agents — this is the AI governance pattern)
   - §1.14 PostHog Admin (feature flags + experiments)
   - §1.15 LaunchDarkly (gradual rollout, kill switch, targeting rules)
   - §3.2 Feature flag rollout strategies
   - §3.3 Multi-tenant RBAC (for AI tool RBAC)

5. **`/home/z/my-project/src/lib/ai-employee/configs.ts`** — the 7 AI Employee configs (R1-R7). Each has: roleId, roleName, monthlyFee, industries, persona, tools, autonomy, defaultAutonomy, triggers, commandTemplate, config.

6. **`/home/z/my-project/src/lib/ai-employee/employee-loop.ts`** — the `runEmployeeTick` function. Phase 3 admin monitors ticks.

7. **`/home/z/my-project/src/lib/ai-employee/learning-loop.ts`** — the learning loop (`getApprovalRateStats`, `feedRejectedProposalsBack`, `buildLearningFeedback`).

8. **`/home/z/my-project/src/lib/ai-employee/supervisor.ts`** — the supervisor (`checkPolicy`, `checkAndRedact`).

9. **`/home/z/my-project/src/lib/copilot/tool-catalogue.ts`** (or wherever the Copilot tool registry is) — the 1,652-tool catalogue.

10. **`/home/z/my-project/prisma/schema.prisma`** — verify the models: `CopilotTool`, `TenantToolOverride`, `CopilotLearningPair`, `CopilotTenantBudget`, `CopilotTenantSkillMemory`, `CopilotCapabilityEdge`, `AiActionProposal`, `AiActionLog`, `AiEmployeeRoleConfig`, `FeatureFlag`, `FeatureFlagOverride` (created in Phase 1), `AssetPromotion` (existing).

---

## PHASE 3 — STEP-BY-STEP IMPLEMENTATION

### Step 3.1 — Create 4 lib files under `src/lib/admin/`

#### 3.1.1 — `src/lib/admin/ai-employee-admin-service.ts` (~350 LOC)

Exports:
- `listAllEmployees(filters: { roleId?, enabled?, vertical?, tenantId? }, pagination): Promise<{ rows, total }>` — cross-tenant view. For each row: roleId, roleName, tenant name, enabled, last tick at, total proposals 30d, approval rate, total cost 30d, total savings 30d, ROI multiple. Joins `AiEmployeeRoleConfig` (per-tenant enablement) with `AiActionProposal` + `AiActionLog` (for ROI).
- `getEmployeeRoi(filters: { roleId?, tenantId?, fromDate, toDate }): Promise<{ perRole: [{ roleId, count, rupeesSaved }], totalSavings, totalAiCost, roiMultiple }>` — aggregate ROI. Reuse the coaching `roi-service.getCoachingRoiMetrics` pattern but generalized across all verticals.
- `getEmployeeDetail(roleId, tenantId): Promise<{ config, tickHistory, learningLoop, budget, supervisorLogs, roleToggleHistory }>`:
  - `config` — from `AiEmployeeRoleConfig` (per-tenant override) merged with the default from `configs.ts`.
  - `tickHistory` — last 100 `AiActionLog` rows for this role + tenant.
  - `learningLoop` — `getApprovalRateStats(tenantId, roleId)` from `learning-loop.ts` + top 5 rejection reasons + `CopilotLearningPair` rows.
  - `budget` — `CopilotTenantBudget` for this tenant.
  - `supervisorLogs` — last 100 supervisor interventions (PII redactions, budget blocks, authority blocks) from `AiActionLog` with `actionType` containing "supervisor".
  - `roleToggleHistory` — `AdminAuditLog` filtered by `actionType = "ai_employee_toggle"` + `targetId = tenantId`.
- `updateEmployeeConfig(adminCtx, tenantId, roleId, patch: { commandTemplate?, persona?, tools?, autonomy?, triggers?, config? }): Promise<void>` — update `AiEmployeeRoleConfig`. Audit log.
- `toggleRoleGlobally(adminCtx, roleId, enabled: boolean): Promise<{ affectedTenantsCount }>` — enable/disable a role for ALL tenants. Update all `AiEmployeeRoleConfig` rows. Audit log. Super_admin only.
- `monitorTicks(): Promise<{ running: [{ tenantId, roleId, command, startedAt, status }], recentErrors: any[] }>` — live tick monitor. Query `AiActionLog` for ticks started in the last 5 min + not yet completed. For WebSocket live view, use the existing `src/lib/ai-employee-agent-loop.ts` event emitter (or poll every 2 seconds).
- `getLearningLoopHealth(filters: { roleId?, tenantId?, fromDate, toDate }): Promise<{ approvalRatesByRole, rejectionPatterns, learningPairs }>`:
  - `approvalRatesByRole` — for each role, total/approved/rejected/executed/pending counts + approval rate %.
  - `rejectionPatterns` — top 10 rejected action types (group by `actionType`).
  - `learningPairs` — `CopilotLearningPair` rows (preferred vs rejected text + score delta + status).
- `applyLearningPair(adminCtx, pairId): Promise<void>` — update `TenantToolOverride.customExamples` with the preferred text. Set `CopilotLearningPair.status = "applied"`. Audit log.
- `discardLearningPair(adminCtx, pairId): Promise<void>` — set `CopilotLearningPair.status = "discarded"`. Audit log.
- `getBudgetEnforcement(filters: { percentUsedMin?, tenantId? }): Promise<{ tenants: [{ tenantId, budgetInr, remainingBudgetInr, percentUsed, overBudgetAction }] }>` — list tenants with `CopilotTenantBudget` + % used. Filter by > 80% used, > 100% used.
- `updateTenantBudget(adminCtx, tenantId, patch: { budgetInr?, remainingBudgetInr?, overBudgetAction? }): Promise<void>` — update `CopilotTenantBudget`. Audit log. Super_admin only.
- `bulkResetBudgets(adminCtx): Promise<{ resetCount }>` — reset all tenants' `remainingBudgetInr` to `budgetInr`. Super_admin only. Audit log.
- `getSupervisorLogs(filters: { tenantId?, roleId?, fromDate, toDate }, pagination): Promise<{ rows, total }>` — `AiActionLog` with `reasoningTrace` containing "supervisor" or a new `actionType = "supervisor_intervention"`.
- `upgradePlannerModel(adminCtx, newModel: string, rolloutPercent: number): Promise<void>` — gradual rollout of a new planner model. Update `FeatureFlag` "planner_model" with `rolloutPercent`. Audit log. Super_admin only.

#### 3.1.2 — `src/lib/admin/copilot-tool-admin-service.ts` (~350 LOC)

Exports:
- `listTools(filters: { vertical?, destructive?, requiresConfirmation?, enabled?, search? }, pagination): Promise<{ rows, total }>` — list `CopilotTool` rows. For each, compute `callCount30d`, `successRate30d`, `avgDuration30d`, `avgCost30d`, `errorRate30d` from `AiActionLog` (or a new `CopilotToolHealth` aggregation). Paginated (100/page for 1,652 tools).
- `getToolDetail(slug): Promise<{ tool, perTenantOverrides, edges, health }>`:
  - `tool` — the `CopilotTool` row (inputSchema, outputSchema, examples, description, handlerRef, method, destructive, requiresConfirmation, costEstimate, rbacRoles).
  - `perTenantOverrides` — `TenantToolOverride` rows for this tool.
  - `edges` — `CopilotCapabilityEdge` rows where `fromToolSlug = slug` or `toToolSlug = slug`.
  - `health` — `callCount30d`, `successRate30d`, `avgDuration30d`, `avgCost30d`, `errorRate30d`, top 5 error messages. Per-tenant health: top 10 tenants by call count.
- `enableToolGlobally(adminCtx, slug): Promise<{ affectedTenantsCount }>` — set `CopilotTool.enabled = true`. Audit log.
- `disableToolGlobally(adminCtx, slug): Promise<{ affectedTenantsCount }>` — set `CopilotTool.enabled = false`. Warn affected tenants count. Audit log. Confirmation required.
- `enableToolPerTenant(adminCtx, slug, tenantId, enabled: boolean, reason): Promise<TenantToolOverride>` — create/update `TenantToolOverride`. Audit log.
- `updateToolExamples(adminCtx, slug, examples: any[]): Promise<void>` — update `CopilotTool.examples`. Audit log.
- `updateToolDescription(adminCtx, slug, description: string): Promise<void>` — update `CopilotTool.description`. Audit log.
- `updateToolDestructive(adminCtx, slug, destructive: boolean): Promise<void>` — update `CopilotTool.destructive`. Audit log.
- `updateToolRequiresConfirmation(adminCtx, slug, requiresConfirmation: boolean): Promise<void>` — update `CopilotTool.requiresConfirmation`. Audit log.
- `updateToolRbacRoles(adminCtx, slug, rbacRoles: string): Promise<void>` — update `CopilotTool.rbacRoles`. Super_admin only. Audit log.
- `getToolHealth(filters: { vertical?, fromDate, toDate }): Promise<{ totalCalls, avgSuccessRate, avgDuration, avgCost, top10ByCallCount, top10ByErrorRate, top10ByCost }>` — overview health.
- `manageEdges(adminCtx, slug, edges: { fromToolSlug, toToolSlug, edgeType }[]): Promise<void>` — update `CopilotCapabilityEdge` for this tool. Engineering only. Audit log.
- `versionManagement(adminCtx, slug, newVersion: string, rolloutPercent: number): Promise<void>` — gradual rollout of a new tool version. Update `FeatureFlag` `tool_version_<slug>` with `rolloutPercent`. Audit log. Super_admin only.

#### 3.1.3 — `src/lib/admin/asset-promo-admin-service.ts` (~250 LOC)

Exports:
- `listPromos(filters: { status?, vertical?, category?, fromDate?, toDate? }, pagination): Promise<{ rows, total }>` — list `AssetPromotion` rows. Compute `category` (medical, finance, political, other) via keyword detection.
- `getPromoDetail(promoId): Promise<{ tenant, audience, message, schedule, estimatedCost, complianceReview, reports }>`:
  - `tenant` — name, businessType, planTier, `assetPromoTrusted`, `assetPromoSuspended`, past promo count, past promo compliance rate.
  - `complianceReview` — if category is medical/finance/political, compliance officer approval required. Status: pending/approved/rejected.
  - `reports` — list of user reports for this promo.
- `approvePromo(adminCtx, promoId, feedback?: string): Promise<void>` — set `AssetPromotion.status = "approved"`. Audit log.
- `rejectPromo(adminCtx, promoId, reason: string): Promise<void>` — set `AssetPromotion.status = "rejected"`. Audit log.
- `requestChanges(adminCtx, promoId, feedback: string): Promise<void>` — set status to "pending" with feedback. Audit log.
- `complianceApprove(adminCtx, promoId): Promise<void>` — compliance officer approves (for regulated categories). Audit log.
- `markTrusted(adminCtx, tenantId): Promise<void>` — set `Tenant.assetPromoTrusted = true`. Audit log. Super_admin only.
- `revokeTrust(adminCtx, tenantId): Promise<void>` — set `Tenant.assetPromoTrusted = false`. Audit log. Super_admin only.
- `suspendTenant(adminCtx, tenantId, reason: string): Promise<void>` — set `Tenant.assetPromoSuspended = true`. Audit log. Super_admin only.
- `reinstateTenant(adminCtx, tenantId): Promise<void>` — set `Tenant.assetPromoSuspended = false`. Audit log. Super_admin only.
- `getReportedPromos(filters: { fromDate?, toDate? }, pagination): Promise<{ rows, total }>` — list promos reported by users.
- `dismissReport(adminCtx, reportId): Promise<void>` — dismiss a report. Audit log.
- `takeActionOnReport(adminCtx, reportId, action: "suspend_promo"|"suspend_tenant"): Promise<void>` — suspend the promo + optionally suspend the tenant from ASSET. Audit log.
- `promoAnalytics(filters: { fromDate, toDate, vertical? }): Promise<{ avgReach, avgConversion, avgCost, byVertical: any[] }>` — analytics.

#### 3.1.4 — `src/lib/admin/feature-flag-service.ts` (~300 LOC)

Exports:
- `listFlags(filters: { enabled?, lastChangedFrom?, lastChangedTo? }, pagination): Promise<{ rows, total }>` — list `FeatureFlag` rows. For each, compute `enabledForPercentTenants`, `enabledForSpecificTenantsCount`, `enabledForPlanTiers`, `enabledForVerticals`.
- `getFlagDetail(slug): Promise<{ flag, overrides, analytics, auditLog }>`:
  - `flag` — the `FeatureFlag` row (name, description, enabled, rolloutPercent, planTiersJson, verticalsJson).
  - `overrides` — `FeatureFlagOverride` rows.
  - `analytics` — how many tenants see the flag, how many use the gated feature, conversion/retention impact (from `AnalyticsEvent`).
  - `auditLog` — `AdminAuditLog` filtered by `actionType = "flag_change"` + `targetId = slug`.
- `createFlag(adminCtx, params: { name, slug, description, enabled, rolloutPercent?, planTiers?, verticals? }): Promise<FeatureFlag>` — create. Audit log. Engineering only.
- `updateFlag(adminCtx, slug, patch: { name?, description?, enabled?, rolloutPercent?, planTiers?, verticals? }): Promise<void>` — update. Audit log. Engineering only.
- `enablePerTenant(adminCtx, slug, tenantId, enabled: boolean, reason: string): Promise<FeatureFlagOverride>` — create/update override. Audit log.
- `enablePerPlan(adminCtx, slug, planTier: string, enabled: boolean): Promise<void>` — update `FeatureFlag.planTiersJson`. Audit log.
- `enablePerVertical(adminCtx, slug, vertical: string, enabled: boolean): Promise<void>` — update `FeatureFlag.verticalsJson`. Audit log.
- `gradualRollout(adminCtx, slug, targetPercent: number, scheduleDays?: number): Promise<void>` — gradual rollout. If `scheduleDays` provided, auto-schedule via `ScheduledReport`-like cron to increase by `targetPercent / scheduleDays` each day. Audit log.
- `killSwitch(adminCtx, slug): Promise<void>` — instant off. Set `enabled = false` + `rolloutPercent = 0`. Audit log. Engineering only.
- `startAbTest(adminCtx, slug): Promise<void>` — set `FeatureFlag.abTest = true` (50/50 split). Track conversion in `AnalyticsEvent`. Audit log.
- `deleteFlag(adminCtx, slug): Promise<void>` — check usage (warn if any tenant has the flag enabled). Delete. Audit log. Super_admin only.
- `getFlagAnalytics(slug, filters: { fromDate, toDate }): Promise<{ tenantsWithFlagOn, tenantsWithFlagOff, featureUsageByFlagState, conversionImpact, retentionImpact }>` — analytics.

### Step 3.2 — Create ~24 new API routes under `/api/v1/admin/`

**AI Employee routes (6):**
- `GET /api/v1/admin/ai-employees?roleId=&enabled=&vertical=&tenantId=&limit=50&offset=0` — list.
- `GET /api/v1/admin/ai-employees/[roleId]/[tenantId]` — detail.
- `PATCH /api/v1/admin/ai-employees/[roleId]/[tenantId]/config` — edit config.
- `GET /api/v1/admin/ai-employees/roi?roleId=&tenantId=&fromDate=&toDate=` — ROI dashboard.
- `GET /api/v1/admin/ai-employees/ticks/live` — live tick monitor (poll every 2 seconds; for v1, no WebSocket — just polling).
- `POST /api/v1/admin/ai-employees/versions/upgrade` — body: `{ newModel, rolloutPercent }` (super_admin only).
- `GET /api/v1/admin/ai-employees/learning?roleId=&tenantId=&fromDate=&toDate=` — learning loop health.
- `POST /api/v1/admin/ai-employees/learning/[pairId]/apply` — apply learning pair.
- `POST /api/v1/admin/ai-employees/learning/[pairId]/discard` — discard.
- `GET /api/v1/admin/ai-employees/budget?percentUsedMin=&tenantId=` — budget enforcement.
- `POST /api/v1/admin/ai-employees/budget/[tenantId]` — update tenant budget (super_admin only).
- `POST /api/v1/admin/ai-employees/budget/bulk-reset` — bulk reset (super_admin only).
- `GET /api/v1/admin/ai-employees/supervisor-logs?tenantId=&roleId=&fromDate=&toDate=` — supervisor logs.

**Copilot tool routes (7):**
- `GET /api/v1/admin/copilot/tools?vertical=&destructive=&requiresConfirmation=&enabled=&search=&limit=100&offset=0` — list.
- `GET /api/v1/admin/copilot/tools/[slug]` — detail.
- `PATCH /api/v1/admin/copilot/tools/[slug]` — edit (examples, description, destructive, requiresConfirmation).
- `POST /api/v1/admin/copilot/tools/[slug]/enable` — enable globally.
- `POST /api/v1/admin/copilot/tools/[slug]/disable` — disable globally (with confirmation).
- `POST /api/v1/admin/copilot/tools/[slug]/override` — body: `{ tenantId, enabled, reason }` (per-tenant override).
- `GET /api/v1/admin/copilot/tools/[slug]/health?fromDate=&toDate=` — tool health.
- `PATCH /api/v1/admin/copilot/tools/[slug]/rbac` — update RBAC roles (super_admin only).
- `POST /api/v1/admin/copilot/tools/[slug]/edges` — manage edges (engineering only).
- `POST /api/v1/admin/copilot/tools/[slug]/version` — version management (super_admin only).

**ASSET routes (5):**
- `GET /api/v1/admin/asset-promotions?status=&vertical=&category=&fromDate=&toDate=&limit=50&offset=0` — list (extends existing `/review-queue`).
- `POST /api/v1/admin/asset-promotions/[id]/approve` — approve (existing — extend with feedback).
- `POST /api/v1/admin/asset-promotions/[id]/reject` — reject (existing — extend with reason).
- `POST /api/v1/admin/asset-promotions/[id]/compliance-approve` — compliance officer approval.
- `POST /api/v1/admin/asset-promotions/tenants/[tenantId]/trust` — mark trusted (super_admin only).
- `POST /api/v1/admin/asset-promotions/tenants/[tenantId]/suspend` — suspend (super_admin only).
- `POST /api/v1/admin/asset-promotions/tenants/[tenantId]/reinstate` — reinstate (super_admin only).
- `GET /api/v1/admin/asset-promotions/reports?fromDate=&toDate=` — reported promos.
- `POST /api/v1/admin/asset-promotions/reports/[id]/dismiss` — dismiss report.
- `POST /api/v1/admin/asset-promotions/reports/[id]/action` — take action.
- `GET /api/v1/admin/asset-promotions/analytics?fromDate=&toDate=&vertical=` — analytics.

**Feature flag routes (6):**
- `GET /api/v1/admin/feature-flags?enabled=&lastChangedFrom=&lastChangedTo=&limit=50&offset=0` — list.
- `POST /api/v1/admin/feature-flags` — create (engineering only).
- `GET /api/v1/admin/feature-flags/[slug]` — detail.
- `PATCH /api/v1/admin/feature-flags/[slug]` — edit (engineering only).
- `POST /api/v1/admin/feature-flags/[slug]/override` — body: `{ tenantId, enabled, reason }` (per-tenant).
- `POST /api/v1/admin/feature-flags/[slug]/rollout` — body: `{ targetPercent, scheduleDays? }` (gradual rollout).
- `POST /api/v1/admin/feature-flags/[slug]/kill` — kill switch (engineering only).
- `POST /api/v1/admin/feature-flags/[slug]/ab-test` — start A/B test.
- `DELETE /api/v1/admin/feature-flags/[slug]` — delete (super_admin only).
- `GET /api/v1/admin/feature-flags/[slug]/analytics?fromDate=&toDate=` — analytics.

### Step 3.3 — Create 5 admin UI pages

- `src/app/admin/ai-employees/page.tsx` — AI Employee dashboard. Cross-tenant list (R1-R7 × tenants). ROI charts. Live tick monitor (poll every 2s). Learning loop health. Budget enforcement.
- `src/app/admin/ai-employees/[roleId]/[tenantId]/page.tsx` — per-employee detail. Config + tick history + learning + budget + supervisor logs.
- `src/app/admin/copilot-tools/page.tsx` — Copilot tool catalogue. List of 1,652 tools (paginated). Filters. Search. Health indicators.
- `src/app/admin/copilot-tools/[slug]/page.tsx` — per-tool detail. Schema + examples + description + edges + per-tenant overrides + health.
- `src/app/admin/asset-promos/page.tsx` — ASSET promo review queue. Pending promos + reported promos + trusted tenants + suspended tenants.
- `src/app/admin/asset-promos/[id]/page.tsx` — per-promo detail. Approve/reject/request changes/compliance approve.
- `src/app/admin/feature-flags/page.tsx` — feature flag management. List + create + edit.
- `src/app/admin/feature-flags/[slug]/page.tsx` — per-flag detail. Overrides + rollout + kill switch + A/B + analytics + audit log.

### Step 3.4 — Write 5 test files (~200 assertions)

1. **`tests/admin-ai-employee.test.ts`** (~45 assertions):
   - `listAllEmployees` — cross-tenant list. Filters work.
   - `getEmployeeRoi` — per-role ROI (count, rupeesSaved). Total savings + cost + multiple.
   - `getEmployeeDetail` — config + tick history + learning loop + budget + supervisor logs + role-toggle history.
   - `updateEmployeeConfig` — `AiEmployeeRoleConfig` updated. Audit log.
   - `toggleRoleGlobally` — all tenants updated. Audit log. Super_admin only.
   - `monitorTicks` — running ticks + recent errors.
   - `getLearningLoopHealth` — approval rates by role, rejection patterns, learning pairs.
   - `applyLearningPair` — `TenantToolOverride.customExamples` updated. `CopilotLearningPair.status = "applied"`. Audit log.
   - `discardLearningPair` — status → discarded. Audit log.
   - `getBudgetEnforcement` — tenants with % used. Filter by > 80%.
   - `updateTenantBudget` — `CopilotTenantBudget` updated. Audit log. Super_admin only.
   - `bulkResetBudgets` — all tenants reset. Audit log. Super_admin only.
   - `getSupervisorLogs` — PII redactions + budget blocks + authority blocks.
   - `upgradePlannerModel` — FeatureFlag "planner_model" updated. Audit log. Super_admin only.

2. **`tests/admin-copilot-tool.test.ts`** (~45 assertions):
   - `listTools` — paginated (100/page for 1,652 tools). Filters (vertical, destructive, requiresConfirmation, enabled). Search.
   - `getToolDetail` — schema + examples + description + edges + per-tenant overrides + health.
   - `enableToolGlobally` — `CopilotTool.enabled = true`. Audit log. Affected tenants count.
   - `disableToolGlobally` — `CopilotTool.enabled = false`. Audit log. Confirmation required.
   - `enableToolPerTenant` — `TenantToolOverride` created/updated. Audit log.
   - `updateToolExamples` — `CopilotTool.examples` updated. Audit log.
   - `updateToolDescription` — `CopilotTool.description` updated. Audit log.
   - `updateToolDestructive` + `updateToolRequiresConfirmation` — updated. Audit log.
   - `updateToolRbacRoles` — updated. Super_admin only. Audit log.
   - `getToolHealth` — total calls, success rate, duration, cost, top 10 by call/error/cost.
   - `manageEdges` — `CopilotCapabilityEdge` updated. Engineering only. Audit log.
   - `versionManagement` — FeatureFlag `tool_version_<slug>` updated. Super_admin only. Audit log.

3. **`tests/admin-asset-promo.test.ts`** (~35 assertions):
   - `listPromos` — paginated. Filters (status, vertical, category, date). Category auto-detected via keywords (medical, finance, political).
   - `getPromoDetail` — tenant + audience + message + schedule + compliance review + reports.
   - `approvePromo` — status → approved. Audit log.
   - `rejectPromo` — status → rejected. Audit log.
   - `requestChanges` — status → pending with feedback. Audit log.
   - `complianceApprove` — for regulated categories. Audit log.
   - `markTrusted` — `Tenant.assetPromoTrusted = true`. Audit log. Super_admin only.
   - `revokeTrust` — `Tenant.assetPromoTrusted = false`. Audit log. Super_admin only.
   - `suspendTenant` — `Tenant.assetPromoSuspended = true`. Audit log. Super_admin only.
   - `reinstateTenant` — `Tenant.assetPromoSuspended = false`. Audit log. Super_admin only.
   - `getReportedPromos` — list of user reports.
   - `dismissReport` — audit log.
   - `takeActionOnReport` — promo + tenant suspended. Audit log.
   - `promoAnalytics` — avg reach, conversion, cost. By vertical.

4. **`tests/admin-feature-flag.test.ts`** (~40 assertions):
   - `listFlags` — paginated. Filters (enabled, last changed). Compute `enabledForPercentTenants` etc.
   - `getFlagDetail` — flag + overrides + analytics + audit log.
   - `createFlag` — `FeatureFlag` created. Audit log. Engineering only.
   - `updateFlag` — updated. Audit log. Engineering only.
   - `enablePerTenant` — `FeatureFlagOverride` created/updated. Audit log.
   - `enablePerPlan` — `FeatureFlag.planTiersJson` updated. Audit log.
   - `enablePerVertical` — `FeatureFlag.verticalsJson` updated. Audit log.
   - `gradualRollout` — `FeatureFlag.rolloutPercent` updated. If `scheduleDays`, auto-schedule. Audit log.
   - `killSwitch` — `enabled = false` + `rolloutPercent = 0`. Audit log. Engineering only.
   - `startAbTest` — `FeatureFlag.abTest = true`. Audit log.
   - `deleteFlag` — super_admin only. Usage check. Audit log.
   - `getFlagAnalytics` — tenants with flag on/off, feature usage, conversion/retention impact.

5. **`tests/admin-ai-governance.test.ts`** (~35 assertions):
   - Combined AI governance test — the Stripe "agent-tagged restricted keys" pattern from RESEARCH.md §1.1.
   - AI Employee with `autonomy = "approve"` for a destructive tool → action requires human approval. `AiActionProposal.status = "pending"`. Super_admin approves → `status = "executed"`. Audit log.
   - AI Employee over budget → supervisor blocks the action. `AiActionLog` with `actionType = "supervisor_block"` + `reasoningTrace` containing "budget exceeded".
   - AI Employee PII redaction → supervisor redacts PII before action. `AiActionLog` with `reasoningTrace` containing "PII redacted".
   - AI Employee authority block → supervisor blocks "approve" autonomy action from auto-executing.
   - Copilot tool disabled globally → planner cannot select it. Error in agent loop.
   - Copilot tool disabled per-tenant → only that tenant's planner cannot select it.
   - Feature flag gradual rollout → 5% of tenants see the flag (verify via hash(tenantId) % 100 < 5).
   - Feature flag kill switch → all tenants revert to flag-off state within 5 seconds.

### Step 3.5 — Phase 3 acceptance

```bash
cd /home/z/my-project
bun run db:push                                  # 1. Schema unchanged — verify
bun run lint                                     # 2. Lint 0 errors
bun tests/admin-ai-employee.test.ts              # 3. Tests pass
bun tests/admin-copilot-tool.test.ts
bun tests/admin-asset-promo.test.ts
bun tests/admin-feature-flag.test.ts
bun tests/admin-ai-governance.test.ts
bun run dev &                                    # 4. Dev server compiles
sleep 10
# 5. Login as admin → /admin → navigate to AI Employees → list loads
# 6. Click an AI Employee → detail loads with ROI + ticks + learning + budget
# 7. Navigate to Copilot Tools → list of 1,652 tools loads in < 3s (paginated)
# 8. Click a tool → detail loads with examples + description + health
# 9. Navigate to ASSET Promos → review queue loads
# 10. Approve a promo → status changes, audit log created
# 11. Navigate to Feature Flags → list loads
# 12. Create a flag → edit → gradual rollout 5% → kill switch
# 13. All Phase 1 + 2 tests still pass (no regression)
```

### Step 3.6 — Deliverables + worklog

Save report to `/home/z/my-project/backups/ADMIN-PANEL-20261012/PHASE3-IMPLEMENTATION/IMPLEMENTATION-REPORT.md`. Append worklog `ADMIN-PANEL-PHASE3-IMPL-20261012`. Commit: `Admin Panel Phase 3 — AI + Copilot + ASSET + Feature Flags: 4 lib files + 24 API routes + 5 UI pages + 5 test files (~200 assertions)`.

---

## CRITICAL — DO NOT

- DO NOT modify Phase 1/2 lib files or routes (extend only if absolutely necessary).
- DO NOT break Phase 1/2 tests — re-run all 11 prior tests after Phase 3.
- DO NOT skip RBAC + audit log on any Phase 3 route.
- DO NOT disable a Copilot tool globally without warning the affected tenants count.
- DO NOT trigger a feature flag kill switch without confirmation.
- DO NOT skip the AI governance test (`admin-ai-governance.test.ts`) — it validates the Stripe "agent-tagged restricted keys" pattern.

---

## NEXT PHASE HANDOFF

Phase 4 (Analytics + Integrations + Reports + Incidents + White-Label) builds on:
- The full admin foundation (Phase 1 + 2 + 3).
- Phase 4 adds: analytics dashboards, integration management, reports, incident management, white-label reseller, internal KB.

Phase 4 starts by reading `ADMIN-PANEL-PHASE3-IMPL-20261012` + PRD §5 Phase 4.
