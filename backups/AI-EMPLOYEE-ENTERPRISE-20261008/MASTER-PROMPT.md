# MindStack AI — Enterprise-Grade AI Employees (Master Prompt)

**Author:** Z.ai Code, planning session
**Date:** 2026-10-08
**Status:** DRAFT for execution — read in full before starting any phase
**Purpose:** Make the 7 AI Employees (R1 Receptionist → R7 Personal Assistant) enterprise-grade — fix the structural bugs that prevent them from running in production, make them cross-vertical (not salon-only), unify them with the Copilot's tool catalogue + Plan→Act→Verify loop, add per-action ROI tracking, a learning loop, a Supervisor/guardrail layer, and proactive triggers.

---

## 0. Why this prompt exists

The user paid for 7 AI Employees at ₹999–₹1,999/month each (₹9,992/month total). The audit (`backups/AI-EMPLOYEE-ENTERPRISE-20261008/AUDIT-REPORT.md`) found:

1. **Zero AI Employee ticks have ever fired in production** — the Vercel cron hits `/api/v1/scheduler` which requires auth (→ 401 → does nothing). The dedicated tick route is not in any cron config.
2. **Even if a cron fired, the roleId dispatch is broken** — the DB stores `"R1"` but the scheduler + agent loop expect `"R1_receptionist"`. The comparison never matches → zero ticks run.
3. **4 of 6 tick functions do the WRONG JOB** — the role registry says "R3 Customer Service" but `tickAccountant` runs (cash flow, not complaints). The registry says "R4 Inventory Manager" but `tickMarketingManager` runs (sentiment, not stock). Same for R5 and R6. The user pays for one job, gets another.
4. **R7 PA (₹1,999/mo) has a FAKE LLM briefing** — the code imports `createChatWithRetry` but never calls it. The "briefing" is `Today: 0 invoices, ₹0 revenue`.
5. **8 of 11 predictive functions are salon-only** — they query `db.salon*` tables. For 9 of 10 verticals, they silently return empty arrays.
6. **AI Employees share ZERO infrastructure with the Copilot** — 0 references between `src/lib/copilot/` and `src/lib/ai-employee-*.ts`. Two parallel AI agent systems.
7. **"Approve Only" button doesn't execute** — marks the proposal as "approved" but no downstream code executes it.
8. **No RBAC on the main approvals + role-toggle routes** — teammates can approve proposals and toggle AI Employee roles (charging the tenant's subscription).
9. **No learning loop** — AI Employees don't track which proposals are approved vs. rejected.
10. **No cost tracking** — `trackAiUsage()` is NOT called from any `ai-employee-*` file.
11. **`coaching` and `msme` are not in any role's `industries` array** — 2 of 10 verticals are invisible.
12. **No per-role ROI dashboard** — the dashboard shows "Actions Today" count, not rupee value or cost.
13. **3 parallel proactive-AI implementations** — `ai-employee-agent-loop.ts`, `industry-proactive.ts`, `proactive-ai.ts` — none unified.
14. **No tests for the 6 tick functions, 11 predictive functions, or 5 responsive handlers.**

**The user's stated vision:** 7 AI Employees working 24/7 with 3-tier autonomy (auto / notify / approve), proactive (they detect opportunities + propose actions, not just respond to commands), cross-vertical (all 10 business types), with per-role ROI tracking and a learning loop.

**Industry standard (from the research):** The winning architecture = Reasoning Engine + Grounded Tools + Guardrails + Supervisor. MindStack's Copilot already IS this architecture. The key insight: **refactor AI Employees into declarative configs over the shared Copilot loop** — each role = tools subset + persona + autonomy policy + triggers. This eliminates the salon-only bias, eliminates the bespoke tick functions, and unifies the two parallel AI agent systems.

---

## 1. The Vision — Restated for Implementation

7 AI Employees that:

- **Run 24/7 autonomously** — cron-triggered, not requiring owner intervention. Each role has its own schedule (R1 every 5 min during business hours, R2 hourly, R3-R5 daily, R6 every 15 min, R7 daily at 9 AM).
- **Are proactive** — they detect opportunities (inquiry spikes, dormant customers, low stock, seasonal demand) and propose actions (broadcasts, promotions, reminders, reorders). They don't wait to be asked.
- **Work across all 10 verticals** — Restaurant, Retail/Kirana, Salon, Real Estate, Pharmacy, MSME, Electronics, Auto Service, Coaching, Travel, Agency. No salon-only bias.
- **Share the Copilot's tool catalogue** — each role uses a subset of the 86+ wired tools from `src/lib/copilot/tool-catalogue.ts`. No bespoke `db.*` calls.
- **Share the Copilot's Plan→Act→Verify loop** — each role's tick = run the Copilot's `runAgentLoop()` with a role-specific config (tools subset + persona + autonomy policy). No bespoke tick functions.
- **Have 3-tier autonomy** — per-role AND per-action-class. The owner can set "R1 can auto-send reminders but broadcasts need approval."
- **Have 4 trigger types** — schedule (cron), event (event-bus), threshold (metric crosses a line), anomaly (unusual pattern). Each configurable per role per vertical.
- **Track ROI per action** — cost (LLM tokens) + value (time saved, revenue generated) per action. The dashboard shows "R5 Marketer: 12 actions this month, ₹8,000 value, ₹45 cost, net ₹7,955 saved."
- **Learn from feedback** — approved/rejected proposals feed back as examples. The approval rate per role is tracked + displayed. Rejected proposals become "avoid this" examples.
- **Have a Supervisor layer** — before any AI Employee touches money (R3) or customer-facing compliance (R6), a policy + quality check runs (reuse the Copilot's RBAC + budget + PII redaction).
- **Surface their audit trail** — `AiActionLog` is visible in the dashboard's "AI Activity Log" card.
- **Are testable** — every tick function, predictive model, and responsive handler has tests.

---

## 2. The 26 Gaps to Close

From the audit (`backups/AI-EMPLOYEE-ENTERPRISE-20261008/RESEARCH-BRIEF.md`):

### Critical Gaps (9)
| # | Gap | Description |
|---|---|---|
| C1 | No cron triggers AI Employee ticks | Vercel cron hits `/api/v1/scheduler` (requires auth → 401). Tick route not in any cron. |
| C2 | roleId dispatch mismatch | DB stores `"R1"`, scheduler expects `"R1_receptionist"`. Never matches. |
| C3 | Role registry vs. tick function naming mismatch (R2-R6) | 4 of 6 ticks do the WRONG JOB. |
| C4 | R7 PA daily briefing doesn't call LLM | Imports `createChatWithRetry` but never calls it. Fake briefing. |
| C5 | 8 of 11 predictive functions are salon-only | Query `db.salon*`. 9 of 10 verticals get empty results. |
| C6 | AI Employees don't share the Copilot's tool catalogue | 0 references between `src/lib/copilot/` and `src/lib/ai-employee-*.ts`. |
| C7 | "Approve Only" button doesn't execute | Marks "approved" but no downstream execution. |
| C8 | No RBAC on main approvals + role-toggle routes | Teammates can approve + toggle roles (charging subscription). |
| C9 | No learning loop for AI Employees | Don't track approval rates or feed rejected proposals back. |

### Significant Gaps (9)
| # | Gap | Description |
|---|---|---|
| S1 | `coaching` and `msme` not in any role's `industries` array | 2 of 10 verticals invisible. |
| S2 | No cost tracking per AI Employee | `trackAiUsage()` not called from any `ai-employee-*` file. |
| S3 | No per-role ROI dashboard | Shows "Actions Today" count, not rupee value or cost. |
| S4 | `config` JSON field on AiEmployeeRoleConfig never used | Per-role settings (overbooking ceiling, etc.) not implemented. |
| S5 | `AiActionLog` is written but never read | `sharedContext.getRecentActions` never called from any UI. |
| S6 | R7 missing from `ROLE_SCHEDULES` | Even after dispatch fix, R7 would never be cron-triggered. |
| S7 | No tests for tick functions / predictive / responsive | 0% test coverage on the core AI Employee runtime. |
| S8 | 3 parallel proactive-AI implementations | `ai-employee-agent-loop.ts`, `industry-proactive.ts`, `proactive-ai.ts` — none unified. |
| S9 | Event bus is in-process, not Redis pub/sub | Vision says Redis; implementation uses local emitter. |

### Industry-Standard Gaps (8)
| # | Gap | Industry Standard | MindStack |
|---|---|---|---|
| I1 | Reasoning engine + grounded tools | Salesforce Atlas, Sierra | AI Employees call `db.*` directly |
| I2 | Per-action autonomy tiering | Salesforce, Sierra — tier by action CLASS | MindStack tiers by ROLE only |
| I3 | Supervisor/guardrail layer | Sierra — Supervisor enforces policy + quality | No supervisor layer |
| I4 | Per-action ROI tracking | Salesforce, Decagon — cost + value per action | "Actions Today" count only |
| I5 | Learning from approved/rejected proposals | Sierra, Decagon | No learning loop |
| I6 | Proactive triggers bounded to 4 types | schedule, event, threshold, anomaly | All 4 exist in theory, none fire in production |
| I7 | Multi-agent coordination via shared context | Salesforce, Lindy | `shared-context.ts` exists but salon-only |
| I8 | Declarative agent configs over shared loop | Microsoft, Salesforce — agents = config over orchestrator | Bespoke tick functions with hardcoded logic |

---

## 3. Target Architecture

### 3.1 The Declarative AI Employee Config

Each AI Employee becomes a **declarative config** over the shared Copilot loop:

```typescript
interface AiEmployeeConfig {
  roleId: string                    // "R1" through "R7"
  roleName: string                  // "Receptionist", "Salesperson", etc.
  monthlyFee: number                // 999, 1499, 1999
  industries: string[]              // ["restaurant", "retail", "salon", ...]
  persona: string                   // "You are the Receptionist at {businessName}..."
  tools: string[]                   // subset of Copilot tool slugs: ["broadcast.create", "customer.list", ...]
  autonomy: Record<string, "auto" | "notify" | "approve">  // per-action-class autonomy
  defaultAutonomy: "auto" | "notify" | "approve"           // fallback for unlisted actions
  triggers: AiEmployeeTrigger[]     // proactive triggers
  config?: Record<string, any>      // per-role settings (overbooking ceiling, discount ceiling, etc.)
}

interface AiEmployeeTrigger {
  type: "schedule" | "event" | "threshold" | "anomaly"
  // For "schedule":
  cron?: string                     // "0 9 * * *" (daily at 9 AM)
  // For "event":
  eventName?: string                // "booking.cancelled", "stock.critical", "payment.failed"
  // For "threshold":
  metric?: string                   // "stock.level", "daily.revenue", "customer.churnRisk"
  operator?: "<" | ">" | "==" | "!="
  value?: number
  // For "anomaly":
  anomalyType?: string              // "revenue_drop", "stock_sudden_depletion"
  windowDays?: number               // 7
  // Common:
  verticalDefaults?: Record<string, any>  // per-vertical threshold overrides
}
```

### 3.2 The Shared Loop

Each AI Employee tick = run the Copilot's `runAgentLoop()` with a role-specific config:

```
┌─────────────────────────────────────────────────────────────────────┐
│ AI Employee Tick (cron or event triggered)                           │
│   1. Load the AiEmployeeConfig for the role                          │
│   2. Build a role-specific command (e.g. "Check for low stock and   │
│      propose reorders for items below threshold")                   │
│   3. Call runAgentLoop({                                            │
│        tenantId, userId: "ai-employee-R1",                          │
│        command: roleSpecificCommand,                                │
│        systemContext: { ...copilotContext, roleConfig },             │
│        toolsSubset: config.tools,                                   │
│        autonomyPolicy: config.autonomy,                             │
│      })                                                             │
│   4. The Copilot's Plan→Act→Verify loop runs with the subset of     │
│      tools + the role persona + the per-action autonomy policy       │
│   5. Proposals go to AiActionProposal (same as today)                │
│   6. Tier-0 actions auto-execute; Tier-1 notify; Tier-2 await       │
│      owner approval (same as today)                                 │
│   7. Log to AiActionLog with roleId + cost + value                  │
│   8. Update CopilotTenantSkillMemory with durable facts             │
└─────────────────────────────────────────────────────────────────────┘
```

### 3.3 The 4 Trigger Types

| Type | How it fires | Example |
|---|---|---|
| **schedule** | Cron triggers the tick at a set time | R7 PA daily at 9 AM → "Generate today's briefing" |
| **event** | Event bus emits an event → the role's handler fires | `booking.cancelled` → R1 Receptionist auto-fills waitlist |
| **threshold** | A periodic check detects a metric crossing a threshold | `stock.level < 5` → R4 Inventory Manager proposes a reorder |
| **anomaly** | A periodic check detects an unusual pattern | `daily.revenue` dropped 30% vs 7-day avg → R3 Accountant alerts owner |

### 3.4 The 7 Role Configs (target)

| Role | Tools subset | Default autonomy | Triggers |
|---|---|---|---|
| R1 Receptionist | `customer.list`, `salon.check_availability`, `salon.book_appointment`, `salon.add_to_waitlist`, `broadcast.create` | Auto for reminders, Approve for broadcasts | schedule (every 5 min during business hours) + event (`booking.cancelled`) |
| R2 Salesperson | `customer.list`, `customer.update`, `broadcast.create`, `campaign.create`, `campaign.enroll` | Approve for all | schedule (hourly) + threshold (`customer.churnRisk > 0.7`) |
| R3 Customer Service (Accountant) | `invoice.list`, `invoice.create`, `report.generate`, `ticket.create`, `ticket.assign` | Notify for reports, Approve for invoices | schedule (daily 6 PM) + anomaly (`revenue_drop`) |
| R4 Inventory Manager | `msme.list_products`, `msme.create_work_order`, `report.generate` | Auto for alerts, Approve for reorders | schedule (daily 10 AM) + threshold (`stock.level < 5`) |
| R5 Marketer | `broadcast.create`, `campaign.create`, `campaign.enroll`, `campaign.pause`, `asset-promotion.create` | Approve for all | schedule (daily 10 AM) + event (`festival.upcoming`) |
| R6 Back-Office Assistant | `report.generate`, `ticket.create`, `ticket.close`, `invoice.list` | Notify for reports, Approve for tickets | schedule (every 15 min) + event (`complaint.logged`) |
| R7 Personal Assistant | ALL tools (full Copilot) | Approve for all | schedule (daily 9 AM) |

---

## 4. Implementation Phases

Total estimated effort: ~5,000 LOC across 6 phases. Each phase is independently shippable and testable.

### Phase F1 — Fix Structural Bugs (C1, C2, C3, C4, C7, C8, S6)
**LOC budget:** ~800 · **Files:** ~10 · **Tests:** ~40 assertions

**Deliverables:**
1. **Fix roleId dispatch mismatch (C2):** Change `ROLE_SCHEDULES` in `ai-employee-scheduler.ts` to use `"R1"` through `"R7"` (matching the DB). Update `runAgentTick()` switch in `ai-employee-agent-loop.ts` to match on `"R1"` through `"R7"` (drop the snake_case suffixes). OR change `activateRole()` to store `"R1_receptionist"` style in the DB — pick whichever is less disruptive.
2. **Add cron trigger for AI Employee ticks (C1):** Either add a Vercel cron entry for `/api/v1/ops/ai-employee/tick` (with a non-auth secret like `AI_EMPLOYEE_CRON_SECRET`), OR modify `/api/v1/scheduler` to also call `runScheduledTicks()` from `ai-employee-scheduler.ts` (in addition to `checkScheduledJobs()`). The second option is simpler — the existing Vercel cron already hits `/api/v1/scheduler` every 5 min; we just need to remove the auth requirement OR add a cron-secret bypass.
3. **Reconcile the two role naming conventions (C3):** Pick the 7-role registry naming convention (Salesperson, Customer Service, Inventory Manager, Marketer, Back-Office Assistant, Personal Assistant). Rename the tick functions to match: `tickReceptionist` → keep, `tickSalesAssociate` → `tickSalesperson`, `tickAccountant` → `tickCustomerService`, `tickMarketingManager` → `tickInventoryManager`, `tickOperationsManager` → `tickMarketer`, `tickCustomerSupport` → `tickBackOfficeAssistant`, `tickPersonalAssistant` → keep. Move the tick LOGIC to match the role name — i.e. `tickCustomerService` should do complaint triage (not cash flow), `tickInventoryManager` should do stock alerts (not sentiment), etc. This may require swapping which predictive functions each tick calls.
4. **Make R7 PA actually call the LLM (C4):** In `tickPersonalAssistant`, actually call `createChatWithRetry` with the tenant's daily metrics (today's invoices, revenue, pending approvals, inquiry spikes, win-back candidates) + a system prompt that says "You are the Personal Assistant to the owner of {businessName}. Generate a concise daily briefing in 3-5 bullet points."
5. **Fix "Approve Only" to execute (C7):** In `approval-workflow.ts`, make `approveProposal()` also call `routeExecution()` (same as `executeProposal()` does). OR remove the "Approve Only" button from the UI and keep only "Approve & Execute". Pick the simpler option.
6. **Add RBAC to main routes (C8):** Add `if (ctx.user.role !== "owner") return errorResponse("Only the owner can approve/reject proposals", 403)` to `/api/v1/ops/approvals` POST. Add the same check to `/api/v1/ops/ai-employee` POST (role toggle).
7. **Add R7 to `ROLE_SCHEDULES` (S6):** Add a schedule entry for R7 (daily at 9 AM: `{ roleId: "R7", cron: "0 9 * * *", shouldRunNow: () => true }`).

**Acceptance criteria:**
- `bun run db:seed` (if any schema changes) succeeds.
- `runAgentTick(tenantId, "R1")` correctly dispatches to `tickReceptionist` (not "Unknown role").
- A Vercel cron (or the scheduler route) can trigger AI Employee ticks without auth errors.
- R7 PA's daily briefing contains LLM-generated text (not just "Today: 0 invoices, ₹0 revenue").
- "Approve & Execute" AND "Approve Only" both execute the proposal.
- A teammate (role != "owner") calling `/api/v1/ops/approvals` POST gets 403.
- A teammate calling `/api/v1/ops/ai-employee` POST (role toggle) gets 403.
- `tests/ai-employee-structural.test.ts` — 8+ scenarios: roleId dispatch, cron trigger, naming convention, R7 LLM briefing, approve-executes, RBAC, R7 schedule.

---

### Phase F2 — Cross-Vertical Predictive Models (C5, S1, S8)
**LOC budget:** ~1,200 · **Files:** ~8 · **Tests:** ~60 assertions

**Deliverables:**
1. **Create vertical-aware dispatchers:** Replace `db.salon*` queries with functions that dispatch by `businessType`:
   - `getUpcomingBookings(tenantId, businessType)` → `RestReservation` for restaurants, `CrmSiteVisit` for real estate, `ClinicAppointment` for clinics, `SalonAppointment` for salons, `AutoServiceBooking` for auto, etc.
   - `getStockLevels(tenantId, businessType)` → `InventoryItem` for retail, `SalonProduct` for salons, `MedDrug` for pharmacy, `ElecProduct` for electronics, `MsmeProduct` for MSME, etc.
   - `getCustomerFeedback(tenantId, businessType)` → `SalonFeedback` for salons, `RestFeedback` for restaurants, `ElecReview` for electronics, etc. (or return empty for verticals without feedback tables — that's OK).
   - `getCustomerLTV(tenantId, businessType)` → `Customer.lifetimeValue` (universal), `SalonCustomer` for salons, etc.
   - `getOrderHistory(tenantId, businessType)` → `OrderEvent` (universal), `SalonAppointment.appointmentServices` for salons, `RestOrder` for restaurants, etc.
2. **Rewrite the 8 salon-only predictive functions to use the dispatchers:**
   - `scoreNoShowRisk` → use `getUpcomingBookings()` instead of `db.salonAppointment`
   - `mineCoPurchasePatterns` → use `getOrderHistory()` instead of `db.salonAppointment.appointmentServices`
   - `trackSentimentTrajectory` → use `getCustomerFeedback()` instead of `db.salonFeedback`
   - `forecastDemand` → use `getUpcomingBookings()` or `getOrderHistory()` instead of `db.salonAppointment`
   - `forecastExpiryAwareReorder` → use `getStockLevels()` instead of `db.salonStockMovement + db.salonProduct`
   - `detectBottlenecks` → use `getUpcomingBookings()` instead of `db.salonAppointment`
   - `aggregateComplaintThemes` → use `getCustomerFeedback()` instead of `db.salonFeedback`
   - `predictCustomerLTV` → use `getCustomerLTV()` instead of `db.salonCustomer`
3. **Add `coaching` and `msme` to every role's `industries` array (S1):** Update `ai-employee-roles.ts` to include `"coaching"` and `"msme"` in all 7 roles' `industries` arrays. Create `INDUSTRY_CONFIGS.coaching` and `INDUSTRY_CONFIGS.msme` in `industry-proactive.ts` with appropriate daily/weekly actions.
4. **Unify the 3 parallel proactive-AI implementations (S8):** Make `industry-proactive.ts` runners create `AiActionProposal` rows (same as tick functions do) instead of directly creating Broadcast/ReminderDispatch rows. This gives them the same approval workflow + audit log. The `proactive-ai.ts` content generation should also go through the proposal queue when the content is a broadcast.

**Acceptance criteria:**
- `scoreNoShowRisk(tenantId)` returns non-empty results for a restaurant tenant (not just salon).
- `mineCoPurchasePatterns(tenantId)` returns non-empty results for a retail tenant.
- `getRolesForIndustry("coaching")` returns all 7 roles.
- `getRolesForIndustry("msme")` returns all 7 roles.
- `industry-proactive.ts` runners create `AiActionProposal` rows (visible in the Approvals tab).
- `tests/ai-employee-cross-vertical.test.ts` — 6+ scenarios: each predictive function works for at least 2 non-salon verticals, coaching + msme roles visible, industry-proactive creates proposals.

---

### Phase F3 — Unify with the Copilot's Tool Catalogue + Loop (C6, I1, I8)
**LOC budget:** ~1,500 · **Files:** ~10 · **Tests:** ~50 assertions

This is the **single biggest architecture change** — refactoring AI Employees from bespoke tick functions into declarative configs over the shared Copilot loop.

**Deliverables:**
1. **Create `src/lib/ai-employee/configs.ts`** — the 7 `AiEmployeeConfig` objects (one per role), each defining:
   - `tools`: a subset of the Copilot's tool slugs (from `tool-catalogue.ts`)
   - `persona`: the role's system prompt snippet
   - `autonomy`: per-action-class autonomy policy
   - `triggers`: the 4 trigger types
   - `config`: per-role settings
2. **Create `src/lib/ai-employee/employee-loop.ts`** — the shared tick runner:
   - `runEmployeeTick(tenantId, roleId)` → loads the config → builds a role-specific command → calls `runAgentLoop()` from the Copilot with the tools subset + persona + autonomy policy
   - The Copilot's Plan→Act→Verify loop runs with the subset of tools → proposals go to `AiActionProposal` → auto/notify/approve per the autonomy policy
   - Logs to `AiActionLog` with `roleId` + cost + value
   - Updates `CopilotTenantSkillMemory` with durable facts
3. **Migrate the 7 tick functions:** Replace `tickReceptionist`, `tickSalesperson`, etc. with calls to `runEmployeeTick(tenantId, "R1")`, `runEmployeeTick(tenantId, "R2")`, etc. The old tick logic (predictive functions + responsive handlers) is preserved as the "trigger detection" layer — the triggers call `runEmployeeTick` with a role-specific command like "Stock is low for item X, propose a reorder".
4. **Wire the AI Employee configs into the Copilot's tool catalogue filter:** When `runAgentLoop` is called with an AI Employee context, it only sees the tools in the config's `tools` subset (not all 86+ tools). This is a new optional parameter on `runAgentLoop`: `toolsSubset?: string[]`.
5. **Wire the per-action autonomy policy:** When the Copilot's S4 (confirmation) step runs, it checks the action's autonomy tier from the config's `autonomy` map (not just the tool's `requiresConfirmation` flag). If `autonomy[toolSlug] === "auto"`, skip confirmation. If `"approve"`, create a `CopilotPendingApproval` (or reuse `AiActionProposal` with `autonomyTier=2`).

**Acceptance criteria:**
- `runEmployeeTick(tenantId, "R5")` runs the Copilot's `runAgentLoop` with a tools subset that includes `broadcast.create`, `campaign.create`, etc. (but NOT `invoice.create` or `salon.book_appointment`).
- The AI Employee's proposals appear in the same `AiActionProposal` table as before (backward compatible).
- The AI Employee's tool calls are logged to `CopilotAgentTurn` (same as the Copilot's).
- The AI Employee's durable facts are stored in `CopilotTenantSkillMemory` (same as the Copilot's).
- `tests/ai-employee-unified-loop.test.ts` — 5+ scenarios: R5 tick uses the Copilot loop with a tools subset, proposals go to AiActionProposal, tool calls logged to CopilotAgentTurn, skill memory updated, per-action autonomy respected.

---

### Phase F4 — Per-Action ROI Tracking + Dashboard (S2, S3, S5, I4)
**LOC budget:** ~600 · **Files:** ~5 · **Tests:** ~25 assertions

**Deliverables:**
1. **Add cost tracking to AI Employee LLM calls (S2):** Call `trackAiUsage(tenantId, 1, { roleId })` from every LLM call in the AI Employee stack. Add a `roleId` parameter to `trackAiUsage` (or create a new `trackAiEmployeeUsage` function).
2. **Add per-action ROI tracking:** For each `AiActionProposal` that executes, estimate:
   - **Cost:** LLM tokens consumed (from `trackAiUsage`) + tool execution cost (from `CopilotAgentTurn.cost`)
   - **Value:** Heuristic per action type (broadcast = reach × conversion_rate × avg_order_value; reorder = items × margin; reminder = reminders_sent × show_rate × avg_revenue_per_visit; etc.)
   - Store both on the `AiActionProposal` row (new fields: `estimatedCostPaise`, `estimatedValuePaise`).
3. **Add per-role ROI to the dashboard (S3):** In `ai-employee-tab.tsx`, each role card shows: "This month: N actions, ₹X value, ₹Y cost, net ₹Z saved." Aggregate from `AiActionProposal` rows for the current month.
4. **Surface `AiActionLog` in the dashboard (S5):** The "AI Activity Log" card should show `AiActionLog` rows (not just `AiActionProposal` rows). Each log entry shows: role, action type, behavior mode, result, duration, timestamp.
5. **Add a new API route `GET /api/v1/ops/ai-employee/roi`** that returns the per-role ROI summary (total actions, total cost, total value, net, approval rate).

**Acceptance criteria:**
- Every LLM call in the AI Employee stack is metered via `trackAiUsage` with a `roleId`.
- Each executed `AiActionProposal` has `estimatedCostPaise` + `estimatedValuePaise` populated.
- The dashboard shows per-role ROI: "R5 Marketer: 12 actions, ₹8,000 value, ₹45 cost, net ₹7,955."
- The "AI Activity Log" card shows `AiActionLog` rows.
- `tests/ai-employee-roi.test.ts` — 3+ scenarios: cost tracked, value estimated, dashboard shows ROI.

---

### Phase F5 — Learning Loop + Supervisor + Per-Action Autonomy (C9, I2, I3, I5)
**LOC budget:** ~800 · **Files:** ~6 · **Tests:** ~30 assertions

**Deliverables:**
1. **Add a learning loop for AI Employees (C9, I5):**
   - Track approval rate per role + per action type (from `AiActionProposal` rows: count by status).
   - Feed rejected proposals back as "avoid this" examples in the role's system prompt (similar to the Copilot's `self-learning.ts` pattern — upsert `TenantToolOverride.customExamples` with "AVOID this" notes).
   - The `runEmployeeTick` builds the system context with the approval-rate feedback ("Your last 5 broadcast proposals were all approved" or "3 of your last 5 reorder proposals were rejected — the owner prefers manual reorders. Consider asking before proposing.").
2. **Add a Supervisor/guardrail layer (I3):**
   - Before any AI Employee executes a Tier-0 (auto) action, run a policy check:
     - Is the tenant within budget? (reuse the Copilot's `CopilotTenantBudget` check)
     - Is the action PII-safe? (reuse the Copilot's `redactPii` on any text the LLM generated)
     - Is the action within the role's authority? (check the `autonomy` map — if `auto`, OK; if `approve`, refuse + create a proposal instead)
   - The Supervisor is a function `checkPolicy(tenantId, roleId, toolSlug, args) → { allowed: boolean, reason?: string }`.
3. **Add per-action autonomy tiering (I2):**
   - The `AiEmployeeConfig.autonomy` map is the source of truth: `{ "broadcast.create": "approve", "customer.list": "auto", "reminder.send": "auto", ... }`.
   - The owner can edit this map per role in the dashboard (new UI: a table of action types × autonomy tier per role).
   - The `runEmployeeTick` reads the map and passes it to the Copilot's S4 (confirmation) step.

**Acceptance criteria:**
- The dashboard shows approval rate per role: "R5 Marketer: 80% approval rate (12 approved, 3 rejected this month)."
- Rejected proposals are fed back as "AVOID this" examples in the role's system prompt.
- A Tier-0 action that would exceed the tenant's budget is blocked by the Supervisor.
- A Tier-0 action that would send PII is redacted by the Supervisor.
- The owner can set "R1 can auto-send reminders but broadcasts need approval" in the dashboard.
- `tests/ai-employee-learning.test.ts` — 4+ scenarios: approval rate tracked, rejected proposal fed back, supervisor blocks over-budget action, per-action autonomy respected.

---

### Phase F6 — Proactive Triggers + Multi-Agent Coordination (I6, I7, S4, S9)
**LOC budget:** ~600 · **Files:** ~5 · **Tests:** ~25 assertions

**Deliverables:**
1. **Add 4 trigger types as first-class (I6):**
   - **schedule:** Already implemented (cron → tick). Add R7 to `ROLE_SCHEDULES`.
   - **event:** Wire the event bus to trigger `runEmployeeTick` when an event matches a role's config. E.g. `booking.cancelled` → `runEmployeeTick(tenantId, "R1", { trigger: "event", event: "booking.cancelled", data: {...} })`.
   - **threshold:** Add a periodic check (runs every 5 min via the scheduler) that queries metrics (stock levels, churn risk, revenue) and fires `runEmployeeTick` when a threshold is crossed. Default thresholds per vertical (e.g. stock < 5 for retail, stock < 2 for electronics).
   - **anomaly:** Add a periodic check (runs every hour) that detects anomalies (revenue drop, stock sudden depletion, complaint spike) and fires `runEmployeeTick`.
2. **Multi-agent coordination via shared context (I7):**
   - Make `ai-employee-shared-context.ts` work cross-vertical (replace `db.salon*` with the dispatchers from F2).
   - When R1 detects a no-show risk, it emits a fact into the shared context. When R5 runs its tick, it sees "R1 detected 3 high-risk no-shows today" and can factor that into its marketing proposals (e.g. "send a win-back broadcast to the 3 no-show customers").
3. **Use the `config` JSON field on `AiEmployeeRoleConfig` (S4):** Implement per-role settings (overbooking ceiling for R1, discount ceiling for R5, reorder threshold for R4, etc.). The dashboard exposes an "Advanced Settings" dialog per role.
4. **Upgrade the event bus to Redis pub/sub (S9):** Replace the in-process emitter with `event-bus-redis.ts` (which already exists). This enables multi-process deployments.

**Acceptance criteria:**
- A `booking.cancelled` event triggers `runEmployeeTick(tenantId, "R1")` within 5 seconds.
- Stock dropping below 5 triggers `runEmployeeTick(tenantId, "R4")` within 5 minutes.
- R5's tick sees R1's no-show detections in the shared context.
- The owner can set an overbooking ceiling for R1 in the dashboard.
- `tests/ai-employee-triggers.test.ts` — 5+ scenarios: event trigger, threshold trigger, anomaly trigger, shared context visible across roles, per-role config used.

---

### Phase F7 — Tests + Audit Trail + Polish (S7, S5)
**LOC budget:** ~500 · **Files:** ~8 · **Tests:** ~80 assertions

**Deliverables:**
1. **Add tests for all tick functions (S7):** `tests/ai-employee-ticks.test.ts` — 7 scenarios (one per role): seed a tenant + data → call `runEmployeeTick(tenantId, "R1")` → assert proposals created, tools called, audit log written, skill memory updated.
2. **Add tests for all predictive functions:** `tests/ai-employee-predictive.test.ts` — 11 scenarios (one per function): seed data → call the function → assert correct results for at least 2 verticals (salon + one non-salon).
3. **Add tests for all responsive handlers:** `tests/ai-employee-responsive.test.ts` — 5 scenarios: emit an event → assert the handler fires + creates a proposal.
4. **Surface `AiActionLog` in the dashboard (S5):** Add an "Audit Trail" tab in the AI Employee dashboard that shows `AiActionLog` rows with filters (role, action type, date range, behavior mode).
5. **Add a golden test suite for AI Employees:** `tests/ai-employee-golden/` — 7 scenarios (one per role) that exercise the full tick → proposal → approve → execute → verify flow end-to-end. Run via `bun run test:ai-employee-golden` (add to `package.json`).
6. **Add CI integration:** `.github/workflows/ai-employee-golden.yml` — runs `bun run test:ai-employee-golden` on every PR.

**Acceptance criteria:**
- All 7 tick functions have tests that verify proposals are created.
- All 11 predictive functions have tests that work for at least 2 verticals.
- All 5 responsive handlers have tests that verify event → proposal.
- The dashboard has an "Audit Trail" tab showing `AiActionLog` rows.
- `bun run test:ai-employee-golden` runs all 7 golden scenarios in < 5 min.
- `.github/workflows/ai-employee-golden.yml` runs the suite on every PR.

---

## 5. Acceptance — What "Done" Looks Like

The user activates all 7 AI Employees (₹9,992/month). In return:

> **The AI Employees run 24/7 autonomously.** Every 5 minutes during business hours, R1 Receptionist checks for no-show risks + auto-fills waitlists. Every hour, R2 Salesperson mines co-purchase patterns + proposes reorder nudges. At 6 PM daily, R3 Customer Service forecasts cash flow + detects anomalies. At 10 AM, R4 Inventory Manager checks stock levels + proposes reorders. At 10 AM, R5 Marketer generates broadcast copy + proposes festival campaigns. Every 15 min, R6 Back-Office Assistant tracks sentiment + aggregates complaints. At 9 AM, R7 Personal Assistant generates an LLM-powered daily briefing (not a fake one) + sends a push notification.
>
> **They work across all 10 verticals.** A restaurant gets reservation no-show scoring. A retail store gets inventory reorder suggestions. A pharmacy gets drug expiry alerts. A coaching institute gets fee reminder dispatches. No salon-only bias.
>
> **They share the Copilot's tool catalogue.** R5 Marketer uses `broadcast.create`, `campaign.create`, `asset-promotion.create` from the Copilot's 86+ wired tools. No bespoke `db.*` calls. The proposals go through the same Plan→Act→Verify loop, with the same RBAC, budget tracking, PII redaction, and self-learning.
>
> **The owner sees ROI per role.** "R5 Marketer: 12 actions this month, ₹8,000 value delivered, ₹45 LLM cost, net ₹7,955 saved. 80% approval rate."
>
> **They learn from feedback.** When the owner rejects 3 of R4's reorder proposals, R4's system prompt is updated with "AVOID proposing reorders for items the owner prefers to manage manually." Future proposals are smarter.
>
> **They have a Supervisor.** Before any AI Employee auto-executes an action, the Supervisor checks: is the tenant within budget? Is the action PII-safe? Is the action within the role's authority? If not, it's blocked or escalated to approval.
>
> **They have 4 trigger types.** Schedule (cron), event (booking cancelled → R1 auto-fills waitlist), threshold (stock < 5 → R4 proposes reorder), anomaly (revenue dropped 30% → R3 alerts owner).
>
> **They coordinate.** R1's no-show detections are visible to R5 (who can propose a win-back broadcast). R3's cash flow forecast is visible to R7 (who includes it in the daily briefing).

---

## 6. Execution Order + Parallelism

```
F1 (Structural bugs) ──► F2 (Cross-vertical) ──► F3 (Unified loop) ──► F4 (ROI tracking)
                                                                              │
                                                                              ▼
                                                                        F5 (Learning + Supervisor)
                                                                              │
                                                                              ▼
                                                                        F6 (Triggers + Coordination)
                                                                              │
                                                                              ▼
                                                                        F7 (Tests + Audit + CI)
```

F1 must finish first (the structural bugs block everything).
F2 must finish before F3 (the vertical dispatchers are needed for the unified loop).
F3 must finish before F4 (the ROI tracking needs the unified loop).
F4, F5, F6 can run in parallel after F3.
F7 must finish last (tests need all the above).

**Estimated total: ~5,000 LOC, ~310 new assertions, 6 phases.**

---

## 7. Risk Mitigation

| Risk | Mitigation |
|---|---|
| Renaming tick functions breaks existing proposals in the DB | The `roleId` on existing `AiActionProposal` rows may use the old convention. Add a migration that maps old roleIds to new ones. |
| The Copilot's `runAgentLoop` may not accept a `toolsSubset` parameter | Add it as an optional parameter — when undefined, use all tools (backward compatible). |
| The per-action autonomy map may conflict with the tool's `requiresConfirmation` flag | The autonomy map is the source of truth — if it says "auto", skip confirmation even if the tool says `requiresConfirmation`. |
| The Supervisor may block legitimate actions | Log every block to `AiActionLog` with the reason. The owner can see what was blocked + why. |
| The learning loop may make the AI Employee too conservative | Track the approval rate — if it drops below 30%, stop adding "AVOID" examples (the role is over-correcting). |
| The cron trigger may fail silently (same as today) | Add health checks: if no `AiActionLog` rows for a tenant in 24h, send a push notification to the owner: "Your AI Employees haven't run in 24h. Check your scheduler." |
| The vertical dispatchers may not cover all 10 verticals | Start with the 5 verticals that have the most data (restaurant, retail, salon, pharmacy, electronics) + add the rest iteratively. |

---

## 8. Out of Scope (explicitly)

- **Replacing the Copilot** — the Copilot remains the owner-facing NL command interface. AI Employees are the proactive 24/7 workforce. They share the loop but the Copilot is the entry point for manual commands.
- **Building a new agent framework** — we reuse the Copilot's existing `runAgentLoop`, `tool-catalogue`, `tool-executor`, `context-builder`, `loop-guard`, `planner`, `reflector`, `self-learning`, `llm-judge`.
- **Changing the billing model** — the per-role monthly fee (₹999-₹1,999) stays. The ROI tracking is additive (shows value, doesn't change pricing).
- **Multi-tenant AI Employee sharing** — each tenant's AI Employees are independent. No cross-tenant coordination (except the existing Phase C cross-business co-promo feature).

---

## 9. Files This Prompt Will Create/Modify (summary)

### New files (~15):
- `src/lib/ai-employee/configs.ts` — the 7 `AiEmployeeConfig` objects
- `src/lib/ai-employee/employee-loop.ts` — the shared tick runner (calls `runAgentLoop`)
- `src/lib/ai-employee/vertical-dispatchers.ts` — `getUpcomingBookings()`, `getStockLevels()`, etc.
- `src/lib/ai-employee/supervisor.ts` — the policy/guardrail check
- `src/lib/ai-employee/triggers.ts` — the 4 trigger type handlers
- `src/app/api/v1/ops/ai-employee/roi/route.ts` — per-role ROI endpoint
- `tests/ai-employee-structural.test.ts`
- `tests/ai-employee-cross-vertical.test.ts`
- `tests/ai-employee-unified-loop.test.ts`
- `tests/ai-employee-roi.test.ts`
- `tests/ai-employee-learning.test.ts`
- `tests/ai-employee-triggers.test.ts`
- `tests/ai-employee-ticks.test.ts`
- `tests/ai-employee-predictive.test.ts`
- `tests/ai-employee-responsive.test.ts`
- `tests/ai-employee-golden/` — 7 golden scenarios
- `.github/workflows/ai-employee-golden.yml`

### Modified files (~15):
- `src/lib/ai-employee-roles.ts` — add coaching + msme, reconcile naming, add per-action autonomy
- `src/lib/ai-employee-agent-loop.ts` — fix roleId dispatch, rename tick functions, call LLM for R7
- `src/lib/ai-employee-scheduler.ts` — fix roleId, add R7, wire to scheduler route
- `src/lib/ai-employee-predictive.ts` — replace `db.salon*` with vertical dispatchers
- `src/lib/ai-employee-responsive.ts` — replace `db.salon*` with vertical dispatchers
- `src/lib/ai-employee-shared-context.ts` — make cross-vertical
- `src/lib/ai-employee-proactive-service.ts` — unify with AiActionProposal lifecycle
- `src/lib/industry-proactive.ts` — add coaching + msme, create AiActionProposal rows
- `src/lib/approval-workflow.ts` — fix "Approve Only" to execute
- `src/app/api/v1/ops/approvals/route.ts` — add RBAC
- `src/app/api/v1/ops/ai-employee/route.ts` — add RBAC
- `src/app/api/v1/scheduler/route.ts` — call `runScheduledTicks()` (or add cron bypass)
- `src/components/dashboard/tabs/ai-employee-tab.tsx` — add ROI cards, audit trail tab, per-action autonomy UI, per-role config dialog
- `vercel.json` — add AI Employee cron (if needed)
- `prisma/schema.prisma` — add `estimatedCostPaise`, `estimatedValuePaise` to `AiActionProposal` (if needed)

---

## 10. Appendices (saved alongside this prompt)

- `backups/AI-EMPLOYEE-ENTERPRISE-20261008/RESEARCH-BRIEF.md` — full research + audit + gap analysis
- `backups/AI-EMPLOYEE-ENTERPRISE-20261008/AUDIT-REPORT.md` — raw code audit with file paths + line numbers

---

## 11. Final note to the implementing agent

The user's frustration is real: they pay ₹9,992/month for 7 AI Employees and get:
- Zero ticks firing in production (scheduler broken)
- 4 of 6 ticks doing the wrong job (naming mismatch)
- The most expensive role (R7, ₹1,999) producing a fake LLM briefing
- 8 of 11 predictive functions only working for salons
- No ROI tracking, no learning loop, no Supervisor

This prompt closes all 26 gaps in 6 phases. The single biggest win is **Phase F3** (unify with the Copilot's tool catalogue + loop) — it eliminates the salon-only bias, eliminates the bespoke tick functions, and gives the AI Employees the Copilot's RBAC, budget tracking, PII redaction, and self-learning for free.

Build it in 6 phases, in the order specified, with the acceptance criteria of each phase as the gate to the next. The single most important acceptance test is: **all 7 AI Employee ticks fire on a cron, produce real proposals, and the owner sees per-role ROI in the dashboard.**

— End of master prompt —
