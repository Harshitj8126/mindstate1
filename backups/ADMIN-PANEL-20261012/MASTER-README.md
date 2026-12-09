# ADMIN-PANEL — MASTER README — Phase-wise Implementation Prompts

> **This is the master index for the 4-phase MindStack AI Admin Panel implementation.**
> **Save this file. Refer to it to track progress + know which prompt to execute next.**

---

## What's in this folder

| File | Purpose | Lines |
|---|---|---:|
| `PRD-v1.md` | The comprehensive PRD (1,962 lines) — the authoritative spec for all 4 phases | 1,962 |
| `INVENTORY.md` | Full codebase inventory (1,639 lines) — every vertical, every model, every route | 1,639 |
| `RESEARCH.md` | Industry research + India compliance (992 lines) — 18 platforms + 6 regulations | 992 |
| `PHASE-1-PROMPT.md` | **Phase 1 implementation prompt** — Foundation + Super Admin Dashboard | ~450 |
| `PHASE-2-PROMPT.md` | **Phase 2 implementation prompt** — Support + Billing + Onboarding + Compliance + Impersonation | ~400 |
| `PHASE-3-PROMPT.md` | **Phase 3 implementation prompt** — AI Employee + Copilot + ASSET + Feature Flags | ~380 |
| `PHASE-4-PROMPT.md` | **Phase 4 implementation prompt** — Analytics + Integrations + Reports + Incidents + White-Label + KB | ~420 |
| `MASTER-README.md` | **This file** — interconnection map + how to use the prompts | — |

---

## Phase Interconnection Map (how the phases connect)

```
┌─────────────────────────────────────────────────────────────────────────┐
│                    MINDSTACK AI ADMIN PANEL — 4 PHASES                    │
└─────────────────────────────────────────────────────────────────────────┘

Phase 1: FOUNDATION + SUPER ADMIN DASHBOARD
├── 25 new Admin* Prisma models (ALL models created here — Phase 2/3/4 just populate them)
├── Admin auth (separate JWT + 2FA + RBAC + IP allowlist + password policy)
├── getAdminAuthContext + assertCanAccess + writeAdminAuditLog (used by ALL phases)
├── Super admin dashboard (overview + MRR + query volume + AI cost + error rate)
├── Tenant management (list + detail + suspend/reactivate/cancel + health)
├── Team management (invite + roles + permissions + deactivate + session revoke)
├── Audit log (writeAdminAuditLog + query + export + PII access log + retention)
└── 6 test files (~180 assertions)
        │
        ▼ (Phase 2 depends on: AdminUser, AdminAuditLog, getAdminAuthContext, assertCanAccess, writeAdminAuditLog, admin UI layout)

Phase 2: SUPPORT + BILLING + ONBOARDING + COMPLIANCE + IMPERSONATION
├── Support ticketing (inbox + ticket detail + SLA + round-robin + CSAT + canned responses)
├── Billing (subscriptions + refunds + credits + prorate + Razorpay + reconciliation + GST + dunning)
├── Onboarding (list + assign + remind + complete-on-behalf + funnel analytics)
├── Compliance (DSAR + data export + data deletion + 30-day grace + GST returns + CERT-In + RBI + TRAI)
├── Impersonation (time-limited JWT + read-only by default + audit + tenant notification)
├── Cron jobs (SLA check, dunning, retention, CSAT, onboarding reminders)
└── 5 test files (~200 assertions)
        │
        ▼ (Phase 3 depends on: all Phase 1 + 2 foundation, especially the audit log + RBAC + impersonation patterns)

Phase 3: AI EMPLOYEE + COPILOT + ASSET + FEATURE FLAGS
├── AI Employee admin (list + ROI + config + tick monitor + learning loop + budget + supervisor logs)
├── Copilot tool catalogue admin (1,652 tools: list + enable/disable + examples + description + health + edges)
├── ASSET promo review (approve/reject + compliance + trusted + suspended + reports)
├── Feature flag management (CRUD + per-tenant + per-plan + per-vertical + gradual + A/B + kill switch)
├── AI governance (Stripe "agent-tagged restricted keys" pattern)
└── 5 test files (~200 assertions)
        │
        ▼ (Phase 4 depends on: all Phase 1 + 2 + 3 foundation, especially the analytics + incident + compliance patterns)

Phase 4: ANALYTICS + INTEGRATIONS + REPORTS + INCIDENTS + WHITE-LABEL + KB
├── Analytics dashboards (platform + per-vertical + per-plan + funnel + retention + AI cost + errors + realtime + custom report)
├── Integration management (11 integrations + rotate key + test webhook + per-tenant + delivery log + POS)
├── Reports (scheduled + on-demand + custom + delivery + regulatory: GST, DPDP, CERT-In, RBI, TRAI)
├── Incident management (create + acknowledge + resolve + post-mortem + 6-hour CERT-In + on-call + Slack)
├── White-label reseller (CRUD + revenue share + custom domain + branding applied)
├── Internal KB (articles + search + categories + version history + link to tickets)
├── Deprecate admin-tab.tsx (add banner + redirect button)
└── 5 test files (~200 assertions)

         ↓
   ADMIN PANEL COMPLETE
   25 models + 127 routes + 22 lib files + 30 UI pages + 21 test files (~780 assertions)
```

---

## How to use these prompts

### Step-by-step execution

1. **Start with Phase 1.** Paste the entire content of `PHASE-1-PROMPT.md` to the AI assistant. The assistant will:
   - Read the PRD + INVENTORY + RESEARCH files first.
   - Add 25 new `Admin*` Prisma models to `schema.prisma` + run `db:push`.
   - Create 5 lib files under `src/lib/admin/` (auth-service, rbac-service, audit-log-service, tenant-service, team-service).
   - Create ~30 new admin API routes under `/api/v1/admin/`.
   - Create 7 admin UI pages under `src/app/admin/`.
   - Write 6 test files (~180 assertions).
   - Run `bun run db:push` + `bun run lint` + all 6 tests.
   - Save implementation report + append worklog + commit to git.

2. **After Phase 1 is complete, move to Phase 2.** Paste the entire content of `PHASE-2-PROMPT.md`. The assistant will:
   - Read the Phase 1 worklog entry to understand what was built.
   - Build on the Phase 1 foundation (AdminUser, AdminAuditLog, getAdminAuthContext, etc.).
   - Create 5 new lib files + ~32 new API routes + 9 UI pages + 5 test files.
   - Re-run all Phase 1 tests to verify no regression.
   - Save + worklog + commit.

3. **After Phase 2 is complete, move to Phase 3.** Paste `PHASE-3-PROMPT.md`.

4. **After Phase 3 is complete, move to Phase 4.** Paste `PHASE-4-PROMPT.md`.

5. **After Phase 4, the admin panel is complete.** Run the FINAL ACCEPTANCE checklist from `PHASE-4-PROMPT.md`.

### Rules for the assistant

- **Execute phases in order** — Phase 2 cannot start before Phase 1 completes (it depends on the auth + RBAC + audit-log foundation).
- **Each phase is self-contained** — the prompt has all the context needed (file paths, model names, route paths, test scenarios).
- **Each phase re-runs all prior tests** — to verify no regression.
- **Each phase saves a report + appends worklog + commits to git** — so progress is never lost.
- **The assistant MUST read the worklog entry from the previous phase before starting the next** — this ensures context continuity.
- **The assistant MUST NOT skip the RBAC enforcement (`assertCanAccess`) or audit log (`writeAdminAuditLog`)** on any admin route.
- **The assistant MUST NOT use `bun run build`** — only `bun run dev`.
- **The assistant MUST use Agent Browser for end-to-end verification** at the end of each phase.

---

## Phase Summary Table

| Phase | LOC | Weeks | New Models | New Routes | New Lib | New UI | Test Files | Assertions |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Phase 1 — Foundation + Super Admin | ~6,000 | 6-8 | 25 | ~30 | 5 | 7 | 6 | ~180 |
| Phase 2 — Support + Billing + Onboarding + Compliance + Impersonation | ~7,000 | 6-8 | 0 | ~32 | 5 | 9 | 5 | ~200 |
| Phase 3 — AI + Copilot + ASSET + Feature Flags | ~6,000 | 5-7 | 0 | ~24 | 4 | 5 | 5 | ~200 |
| Phase 4 — Analytics + Integrations + Reports + Incidents + White-Label + KB | ~6,000 | 5-7 | 0 | ~25 | 6 | 9 | 5 | ~200 |
| **Total** | **~25,000** | **22-30** | **25** | **~111** | **20** | **30** | **21** | **~780** |

---

## What the admin panel covers (every single thing)

### 11 Business Verticals
restaurant, medical_store (pharmacy + clinic + small hospital), retail (kirana), salon, real_estate, electronics, auto_service, travel, agency, msme, coaching, other

### 14 Core Platform Layers
1. AI Chatbot (RAG, multi-channel, multi-lingual)
2. AI Copilot (1,652 tools, Plan→Act→Verify loop)
3. AI Employees (R1-R7)
4. ASSET (consumer storefront + paid promotions)
5. Knowledge Base
6. Conversations/Inbox
7. Team Collaboration
8. Billing/Subscription (5 plans + 4 AI tiers + add-ons)
9. Notifications
10. Automation
11. Integrations (11 third-party services)
12. Analytics
13. GST/Invoicing
14. Admin Console (the thing we're building)

### 6 Admin Personas
1. Super Admin (Rohan, founder/CTO)
2. Support Agent (Priya, L1 support)
3. Billing Agent (Vikram, finance)
4. Onboarding Specialist (Anjali, customer success)
5. Compliance Officer (Suresh, legal/security)
6. Engineering / DevOps (Karan)

### 20 Functional Requirement Sections
1. Super Admin Dashboard
2. Tenant Management
3. Team Management
4. Support Ticketing
5. Billing + Subscription Management
6. AI Employee Management
7. Copilot Tool Catalogue Management
8. ASSET Promotion Review Queue
9. Feature Flag Management
10. Audit Log + Security
11. Impersonation
12. Analytics + Monitoring
13. Integration Management
14. Onboarding Management
15. Compliance + DPDP/Privacy
16. Notifications + Alerts
17. White-Label Admin Branding
18. Owner-Commands + Bulk Operations
19. Knowledge Base (Internal)
20. Reports + Exports

### India Compliance
- DPDP Act 2023 (30-day DSAR, 72-hour breach, ₹250 crore penalty)
- GST (18%, HSN 998314, e-invoice via IRP, GSTR-1/3B/9)
- RBI (7-day refund TAT, UPI AutoPay, tokenization)
- CERT-In (6-hour incident reporting, Annexure I/II/III)
- TRAI (DLT template registration, NDNC, 10 AM - 9 PM window)
- IT Rules 2021 (grievance officer, monthly compliance report)

### RBAC Matrix
7 admin roles × 19 sections = full permission matrix (see PRD §4.5)

---

## File locations (where everything lives)

- PRD: `/home/z/my-project/backups/ADMIN-PANEL-20261012/PRD-v1.md`
- Inventory: `/home/z/my-project/backups/ADMIN-PANEL-20261012/INVENTORY.md`
- Research: `/home/z/my-project/backups/ADMIN-PANEL-20261012/RESEARCH.md`
- Phase 1 Prompt: `/home/z/my-project/backups/ADMIN-PANEL-20261012/PHASE-1-PROMPT.md`
- Phase 2 Prompt: `/home/z/my-project/backups/ADMIN-PANEL-20261012/PHASE-2-PROMPT.md`
- Phase 3 Prompt: `/home/z/my-project/backups/ADMIN-PANEL-20261012/PHASE-3-PROMPT.md`
- Phase 4 Prompt: `/home/z/my-project/backups/ADMIN-PANEL-20261012/PHASE-4-PROMPT.md`
- Master README: `/home/z/my-project/backups/ADMIN-PANEL-20261012/MASTER-README.md` (this file)
- Worklog: `/home/z/my-project/worklog.md` (entries `ADMIN-PANEL-PRD-20261012`, `ADMIN-PANEL-PHASE1-IMPL-20261012`, `ADMIN-PANEL-PHASE2-IMPL-20261012`, `ADMIN-PANEL-PHASE3-IMPL-20261012`, `ADMIN-PANEL-PHASE4-IMPL-20261012`)

---

## Quick start command

When you're ready to implement, paste this to the assistant:

> "Read `/home/z/my-project/backups/ADMIN-PANEL-20261012/MASTER-README.md` to understand the 4-phase plan. Then execute Phase 1 by reading + following `/home/z/my-project/backups/ADMIN-PANEL-20261012/PHASE-1-PROMPT.md` precisely. Read the PRD + INVENTORY + RESEARCH files first. Implement all 25 new Admin* Prisma models + admin auth + RBAC + super admin dashboard + tenant management + team management + audit log + 6 test files. Run db:push, lint, tests. Save backup + commit to git. After Phase 1, wait for my confirmation before starting Phase 2."

Then, after Phase 1 completes:

> "Execute Phase 2 by reading + following `/home/z/my-project/backups/ADMIN-PANEL-20261012/PHASE-2-PROMPT.md` precisely. Read the Phase 1 worklog entry first. Implement support ticketing + billing + onboarding + compliance + impersonation. Re-run all Phase 1 tests. Save + commit."

Repeat for Phase 3 + Phase 4.

---

## End of MASTER README

The 4 phase prompts are interconnected, each starting exactly where the previous left off. No context is lost between phases. Every requirement from the PRD is covered. Every single feature, every workflow, every test scenario is specified.

When all 4 phases are complete, the MindStack AI Admin Panel will be production-ready — a unified, RBAC-enforced, multi-tenant admin console covering the entire platform (11 verticals + 14 layers + 411 models + 1,304 routes + 1,652 Copilot tools + 7 AI Employees + 11 integrations + 16 billing products) with full India compliance (DPDP + GST + CERT-In + RBI + TRAI).
