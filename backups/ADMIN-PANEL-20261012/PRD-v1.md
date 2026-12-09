# MINDSTACK-AI-ADMIN-PANEL-PRD-2026 (v1 — Unified Multi-Tenant Admin Console)

> **Product Requirements Document for the MindStack AI Admin Panel — the single most important deliverable for our team to operate the entire platform.**
> **Status:** Draft v1 — supersedes the fragmented 17-route + 3289-line `admin-tab.tsx` (Phase 9 + Phase 11 owner-only admin) with a unified, RBAC-enforced, multi-tenant admin console covering the ENTIRE MindStack AI platform.
> **Scope:** Build an enterprise-grade admin console at `/admin` (separate Next.js route group, NOT the tenant dashboard) covering all 11 business verticals + all 14 core platform layers + all 411 Prisma models + all 1 304 API routes + all 72 dashboard tabs + all 1 652 Copilot tools + all 7 AI Employees (R1-R7) + all ASSET promotions + all 16 billing products (5 base plans + 4 AI tiers + 4 add-ons + 3 bundles) + all 11 integrations + all team members + all support tickets + all feature flags + all audit logs. The admin panel will be operated by 6 admin personas (super_admin, admin, support_agent, billing_agent, onboarding_specialist, compliance_officer, engineering) with granular RBAC (7 roles × 19 sections), full audit trail, impersonation, DPDP/GST/CERT-In/RBI/TRAI compliance, white-label reseller support, and India-specific regulatory reporting.
> **Reuse statement:** All existing admin infrastructure (17 routes under `/api/v1/admin/*` + 3 289-line `admin-tab.tsx` + `TeamInvite` model + `FeatureFlag` model + `TenantPaymentConfig` model + `User.role` (owner|admin|viewer) + `User.scope` (allowedChannelIds, allowedLabelIds, maskPhoneNumbers, canSendReplies, canManageTeam, canUseBulkActions) + `User.availability` (available|away) + `User.tokensInvalidAt` (instant revocation) + `Tenant.status` (active|suspended|cancelled) + `Tenant.assetPromoTrusted` + `Tenant.assetPromoSuspended` + `AnalyticsEvent` model + `AiActionProposal` model + `AiActionLog` model + `CopilotLearningPair` model + `CopilotTenantBudget` model + `CopilotTenantSkillMemory` model + `TenantToolOverride` model + `CopilotCapabilityEdge` model + `logEvent` helper from `src/lib/api-helpers.ts` + `signToken`/`verifyToken` from `src/lib/auth.ts` + existing `getAuthContext` pattern + existing `errorResponse`/`json` helpers). All NEW models are prefixed `Admin*` (e.g. `AdminUser`, `AdminRole`, `AdminPermission`, `AdminAuditLog`, `SupportTicket`, `SupportTicketMessage`, `FeatureFlagOverride`, `ImpersonationSession`, `ComplianceReport`, `BillingAdjustment`, `TenantHealthMetric`, `SystemAlert`, `AdminNotification`, `OnboardingChecklist`, `DataExportRequest`, `DataDeletionRequest`, `AdminApiKey`, `Reseller`, `ResellerTenant`, `ScheduledReport`, `Incident`, `IntegrationHealth`, `BulkOperation`, `KnowledgeArticle`, `CannedResponse`). All NEW lib files under `src/lib/admin/`. All NEW API routes extend `/api/v1/admin/` (do NOT duplicate existing 17 routes — extend them). All NEW dashboard pages live under `src/app/admin/` (separate Next.js route group with its own layout + auth guard for super_admin/admin roles only). The existing tenant dashboard `src/components/dashboard/tabs/admin-tab.tsx` (3 289 lines, owner-only) will be DEPRECATED after Phase 4 — its features migrate to the new admin console.
> **New model prefix:** `Admin*` (e.g. `AdminUser`, `AdminRole`, `AdminPermission`, `AdminAuditLog`, `SupportTicket`, `SupportTicketMessage`, `FeatureFlagOverride`, `ImpersonationSession`, `ComplianceReport`, `BillingAdjustment`, `TenantHealthMetric`, `SystemAlert`, `AdminNotification`, `OnboardingChecklist`, `DataExportRequest`, `DataDeletionRequest`, `AdminApiKey`, `Reseller`, `ResellerTenant`, `ScheduledReport`, `Incident`, `IntegrationHealth`, `BulkOperation`, `KnowledgeArticle`, `CannedResponse`). The existing `User` model (tenant users) stays unchanged — `AdminUser` is a SEPARATE model for MindStack's internal team.
> **New lib folder:** `src/lib/admin/`
> **New API routes:** extend `/api/v1/admin/` (do NOT duplicate existing 17 routes). New sub-paths only — e.g. `/api/v1/admin/auth/login`, `/api/v1/admin/tenants`, `/api/v1/admin/tenants/[id]/impersonate`, `/api/v1/admin/support/tickets`, `/api/v1/admin/billing/refunds`, `/api/v1/admin/ai-employees/roi`, `/api/v1/admin/copilot/tools/[slug]/examples`, `/api/v1/admin/feature-flags/[slug]/rollout`, `/api/v1/admin/audit-log/export`, `/api/v1/admin/compliance/dsar/[id]/process`, `/api/v1/admin/integrations/[name]/rotate-key`, `/api/v1/admin/incidents/[id]/acknowledge`.
> **New dashboard pages:** under `src/app/admin/` (separate Next.js route group). Pages: `src/app/admin/layout.tsx`, `src/app/admin/page.tsx` (super admin dashboard), `src/app/admin/tenants/page.tsx`, `src/app/admin/tenants/[id]/page.tsx`, `src/app/admin/team/page.tsx`, `src/app/admin/support/page.tsx`, `src/app/admin/support/[id]/page.tsx`, `src/app/admin/billing/page.tsx`, `src/app/admin/billing/subscriptions/[id]/page.tsx`, `src/app/admin/ai-employees/page.tsx`, `src/app/admin/copilot-tools/page.tsx`, `src/app/admin/asset-promos/page.tsx`, `src/app/admin/feature-flags/page.tsx`, `src/app/admin/audit-log/page.tsx`, `src/app/admin/integrations/page.tsx`, `src/app/admin/onboarding/page.tsx`, `src/app/admin/compliance/page.tsx`, `src/app/admin/reports/page.tsx`, `src/app/admin/incidents/page.tsx`, `src/app/admin/kb/page.tsx`, `src/app/admin/settings/page.tsx`, `src/app/admin/auth/login/page.tsx`, `src/app/admin/auth/2fa/page.tsx`.
> **Estimated total LOC:** ~25 000 across 4 phases (Phase 1: ~6 000; Phase 2: ~7 000; Phase 3: ~6 000; Phase 4: ~6 000).
> **Estimated effort:** 20-28 weeks (4 sequential phases).

---

## 1. Vision + Problem Statement

MindStack AI is a **multi-tenant SaaS platform** powering India's small businesses with personalised AI. As of 2026-10-12, the platform consists of:

- **411 Prisma models** (file: `/home/z/my-project/prisma/schema.prisma`)
- **1 304 API route.ts files** under `/home/z/my-project/src/app/api/v1/`
- **72 dashboard tab components** under `/home/z/my-project/src/components/dashboard/tabs/`
- **1 652 Copilot tools** in the `CopilotTool` Prisma table (752 cross-vertical + 900 vertical-specific — counted via `db.copilotTool.count()`; the prompt's "86+" was stale)
- **7 AI Employee roles** (R1-R7) at `/home/z/my-project/src/lib/ai-employee/configs.ts`
- **11 business verticals + "other"** (restaurant, medical_store, retail, salon, real_estate, electronics, auto_service, travel, agency, msme, coaching, other)
- **14 core platform layers** (AI Chatbot, AI Copilot, AI Employees, ASSET, Knowledge Base, Conversations/Inbox, Team Collaboration, Billing/Subscription, Notifications, Automation, Integrations, Analytics, GST/Invoicing, Admin Console)
- **16 billing products** (5 base plans: student/starter/growth/professional/business + 4 AI tiers: ai_chatbot/ai_assistant/ai_employee/ai_workforce + 4 add-ons + 3 bundles — see `src/lib/plans.ts`)
- **11 integrations** (Razorpay, WhatsApp Business API, Instagram Graph API, Firebase Auth + FCM, Google Maps, Porter, ONDC, IRP/e-invoice, ABHA/Ayushman Bharat, POS connectors: Tally/Vyapar/Petpooja/Marg/Smartpriya, generic Webhook)
- **11 `IndustryProactiveConfig` entries** at `/home/z/my-project/src/lib/industry-proactive.ts` (22 daily actions + 11 weekly actions + 19 broadcast templates + 11 recommendation patterns)
- **17 existing `/api/v1/admin/*` routes** (Phase 9 + Phase 11 admin console)
- **1 owner-only `admin-tab.tsx`** at `/home/z/my-project/src/components/dashboard/tabs/admin-tab.tsx` (3 289 lines, 4 sub-tabs, 35 sub-components, 11 distinct API calls)
- **46 files checking `user.role === "owner"`** + **12 files checking `UserScope` fields** (allowedChannelIds, maskPhoneNumbers, canSendReplies, canManageTeam, canUseBulkActions)

### The problem (every single one of these is a real operational gap)

1. **No unified admin console** — admin capabilities are fragmented across 17 routes + a 3 289-line owner-only tab. The team opens 5+ browser tabs to debug one tenant issue (overview, analytics, team, asset-promo, customer-data-requests). Average issue-resolution time: 25 minutes (Stripe's internal benchmark is 5 minutes).

2. **No RBAC beyond "owner vs not"** — the existing 17 admin routes ALL check `if (ctx.user.role !== "owner") return errorResponse(..., 403)`. There is no support_agent role, no billing_agent role, no compliance_officer role, no onboarding_specialist role, no engineering role. The MindStack team cannot hire L1 support + billing + compliance + onboarding specialists because they'd have to be tenant "owner" users (full access to everything including billing refunds + DPDP data deletion).

3. **No support ticketing system** — tenants "raise issues" via WhatsApp to a personal number or via email to support@mindstack.ai. The team manually logs issues in a Notion table. SLA tracking is impossible. CSAT is never measured. Round-robin assignment doesn't exist. Canned responses are in a Notion doc. Engineering escalation requires copy-pasting the Notion content into Slack #engineering. **Industry benchmark (Zendesk + Intercom + Freshdesk): ticketing-first customer support with SLA + CSAT + macros + analytics is table-stakes for any B2B SaaS > ₹5 cr ARR.**

4. **No tenant onboarding management** — when a tenant signs up, no one on the MindStack team is notified. No onboarding specialist is auto-assigned. The 5-step onboarding (Step 1: name → Step 2: upload → Step 3: WhatsApp → Step 4: widget → Step 5: test) completion % per tenant is invisible to the team. Tenants drop off after Step 2 (upload) at a 60% rate (Mixpanel funnel benchmark for B2B SaaS onboarding). The team cannot send reminders to incomplete tenants. Cannot call tenants proactively. Cannot complete steps on the tenant's behalf (with consent) when they're stuck.

5. **No billing admin beyond `add-on/purchase` + `add-on/verify`** — there is NO admin UI to:
   - Change a tenant's plan with prorate (the route exists at `/api/v1/admin/subscription` but it's a POST endpoint, not a UI)
   - Refund a payment (the team uses direct DB access + Razorpay dashboard)
   - Issue a credit (the team uses direct DB access)
   - Extend a trial (the team uses direct DB access)
   - Reconcile Razorpay settlements vs `UniversalPayment` rows (the team exports both to CSV + does a vlookup manually)
   - Generate a GST invoice for the SaaS itself (the team uses Zoho Books separately)
   - Manage dunning (failed payment retries — the team manually retries via Razorpay dashboard)
   **Industry benchmark (Stripe Dashboard + Chargebee + Zoho Subscriptions): billing admin is a first-class citizen with prorate calculator + refund approval workflow + credit note + settlement reconciliation + GST invoices + dunning automation.**

6. **No feature flag UI** — the `FeatureFlag` model exists (`/home/z/my-project/prisma/schema.prisma` line 7687) but there's no admin UI to create/edit/enable/disable flags. Engineers set flags via direct DB access (`bun -e "db.featureFlag.update({...})"`). Gradual rollout (5% → 25% → 50% → 100%) is impossible — flags are binary on/off. Per-tenant override exists in the schema (`FeatureFlagOverride` is proposed in this PRD) but no UI. **Industry benchmark (LaunchDarkly + PostHog + Flagsmith): feature flag admin with targeting rules + gradual rollout + A/B + kill switch + audit log is table-stakes.**

7. **No audit trail for admin actions** — when an admin (currently only the owner) suspends a tenant, issues a refund, or changes a feature flag, NOTHING is logged. The team cannot answer "who suspended tenant X on date Y and why?" without git-archaeology on the DB dump. **Industry benchmark (AWS CloudTrail + Vercel Audit Log + Stripe Events): every admin action logged with who + what + when + target + reason + IP + user-agent, retained for 7 years (financial) / 3 years (general), immutable storage.**

8. **No impersonation** — when a tenant reports "my dashboard shows a weird error", the support agent cannot see what the tenant sees. The agent has to ask the tenant to share their screen via Zoom, or worse, share their login. **Industry benchmark (Stripe "View as customer" + Intercom "Impersonate user" + Zendesk "Login as end-user"): time-limited (60 min) + reason-required + read-only by default + audit-logged + tenant-notified-after.**

9. **No DPDP/privacy data export + deletion workflow** — the route `/api/v1/admin/customer-data-requests` exists (the model `CustomerDataRequest` exists too) but there's NO UI to:
   - List pending DSARs with due-by date (DPDP: 30 days)
   - Process a DSAR (gather all tenant data → zip → secure download link)
   - Process a deletion (soft delete → 30-day grace → hard delete with cascade across 411 models)
   - Generate the DPDP annual report
   - Notify the Data Principal (tenant) when DSAR is complete
   **Industry benchmark (Stripe Privacy Portal + Vercel DSAR Center): DSAR is a first-class admin workflow with SLA tracking + auto-escalation + compliance officer dashboard.**

10. **No AI Employee governance** — the team cannot see which AI Employee roles are active for which tenants. Cannot see per-employee ROI across all tenants (cost vs savings vs multiple). Cannot see the live tick monitor (which ticks are running now + their results + errors). Cannot override a per-tenant AI Employee config (e.g. change R3's autonomy for `coaching.mark_attendance` from "auto" to "approve" for one tenant). Cannot update the planner model version globally. Cannot see the learning loop health (approval rates + rejection patterns). **Industry benchmark (OpenAI Console + Anthropic Workbench + Stripe Agent Dashboard): AI governance is the new admin frontier — see the RESEARCH.md §1.1 Stripe restricted keys for autonomous agents pattern.**

11. **No Copilot tool catalogue admin** — the `CopilotTool` table has 1 652 rows. The team cannot:
   - See which tools are enabled/disabled globally
   - See per-tenant overrides (the `TenantToolOverride` model exists but no UI)
   - Edit tool examples (improve few-shot learning)
   - Edit tool description (steer planner selection)
   - See tool health (call count, success rate, avg duration, avg cost, error rate per tool)
   - Manage tool edges (prerequisite chains — `broadcast.send` requires `broadcast.create`)
   **Industry benchmark (LangSmith tool registry + Zapier app directory admin + n8n node management): tool catalogue is a managed artefact with versioning + health + RBAC.**

12. **No ASSET promo compliance review UI** — the route `/api/v1/admin/asset-promotion/review-queue` exists but:
   - No compliance officer role for regulated categories (medical, finance, political)
   - No bulk approve/reject
   - No trusted-tenant fast lane UI (the `Tenant.assetPromoTrusted` flag exists but no UI to set it)
   - No suspension UI (the `Tenant.assetPromoSuspended` flag exists but no UI to set it)
   - No reported-promos queue (users report promos via email — no central queue)
   - No promo analytics (avg reach, avg conversion, avg cost per promo, by vertical)

13. **No platform health monitoring** — the team has no dashboard to see:
   - MRR / ARR / churn in real-time
   - Query volume by channel (Website/WhatsApp/Instagram/SMS/Email)
   - AI cost breakdown (LLM + WhatsApp + Razorpay) by tenant + by AI Employee role + by Copilot tool
   - Error rate (5xx + 4xx) by API route
   - Integration status (WhatsApp/Instagram/Razorpay/Firebase up/down)
   - Active AI Employee ticks in the last hour
   - Pending admin approvals
   **Industry benchmark (Vercel Dashboard + AWS Health Dashboard + Datadog): platform health is a real-time dashboard with alerts + on-call rotation.**

14. **No integration management UI** — the team manages integrations via env vars + direct DB access. Cannot:
   - See which tenants have Razorpay connected (the `TenantPaymentConfig` model exists but no UI)
   - Rotate API keys (the team edits `.env` + restarts the server)
   - Test webhooks (the team sends a curl request)
   - See webhook delivery log (last 100 webhooks per integration + status + response time + retry history)
   - Disable an integration (the team comments out the route + restarts)

15. **No team management for MindStack's own team** — the existing `/api/v1/admin/team` route manages TENANT team members (User.role = owner|admin|viewer). It does NOT manage MindStack's internal team (super_admin, support_agent, billing_agent, etc.). The MindStack team has no SSO, no 2FA, no IP allowlist, no session management, no API keys for programmatic access.

16. **No compliance reporting for India-specific regulations** — the team cannot generate:
   - GST returns (GSTR-1/3B/9) for the SaaS itself
   - TDS certificates
   - DPDP annual report
   - CERT-In quarterly + annual reports (Annexure I/II/III)
   - RBI payment aggregator report
   - TRAI DLT compliance report
   **Industry benchmark (AWS Artifact + Stripe Tax + Zoho Books GST + Tally compliance reports): regulatory reporting is automated + auditable.**

17. **No incident management** — when an integration goes down (e.g. WhatsApp API 503), the team has no:
   - Incident register (create → acknowledge → resolve → post-mortem)
   - 6-hour CERT-In timer (see RESEARCH.md §2.4)
   - Affected-tenants list
   - Status page (public)
   - On-call rotation
   - Slack/PagerDuty integration

18. **No bulk operations** — the team cannot:
   - Bulk suspend 100 tenants on a single plan tier
   - Bulk change plan from "growth" to "professional" for 50 tenants
   - Bulk enable a feature flag for all tenants on a specific plan
   - Bulk email all tenants in a specific vertical about a new feature
   **Industry benchmark (Stripe bulk operations + Shopify bulk via GraphQL + AWS Batch): bulk operations with dry-run + progress + cancel + audit.**

19. **No white-label for resellers** — MindStack cannot offer a white-labelled admin to resellers (MindStack Complete partners). The reseller cannot:
   - See their tenants
   - Brand the admin portal (logo, colors, custom domain `admin.<reseller>.com`)
   - Get a revenue share %
   - Onboard their own tenants (sub-tenants of the reseller)
   **Industry benchmark (Stripe Connect + Shopify Partners + Vercel Enterprise): reseller/agency white-label is a standard SaaS revenue multiplier.**

20. **No internal knowledge base** — the team has onboarding playbooks, common support answers, integration setup guides, billing policies, compliance procedures, incident response runbooks scattered across Notion + Google Docs + Slack messages. There is no central searchable KB linked to support tickets (canned responses).

### Why this matters NOW

MindStack AI is crossing the **100-tenant chasm** where ad-hoc admin tools (direct DB + Prisma Studio + the 3289-line owner-only tab + Notion + Slack) break down. The team is now hiring L1 support, billing, compliance, and onboarding specialists — but they cannot be onboarded without proper RBAC + scoping. The 4-phase Coaching ERP build added 30 new models + 110 routes + 15 tabs — the admin panel MUST cover all of them. India's DPDP Act commenced 13 Nov 2025 (fully in force by 13 May 2027) — non-compliance = ₹250 crore penalty. CERT-In's 6-hour incident reporting window is the tightest in the world — manual reporting is impossible.

### What no competitor offers (MindStack's admin edge)

- **6 specialised admin personas** (super_admin, admin, support_agent, billing_agent, onboarding_specialist, compliance_officer, engineering) — most SaaS admin panels have only 1-3 roles. MindStack's 11 vertical × 14 layer × 1 652-tool complexity requires granular RBAC.
- **AI Employee governance** — first-in-industry admin for AI Employee ROI + tick monitor + config overrides + learning loop health. No competitor (Classplus, Teachmint, Intercom, Stripe) has this because they don't have AI Employees.
- **Copilot tool catalogue admin** — 1 652 tools with versioning + health + RBAC + edges. LangSmith + Zapier are the closest, but neither is integrated with an AI Employee / RAG chatbot / multi-vertical ERP stack.
- **India-specific compliance** — DPDP 30-day DSAR + 72-hour breach + CERT-In 6-hour + GST e-invoice + RBI 7-day refund + TRAI DLT — all in one admin. Stripe Tax + Zoho Books GST cover some of this, but no admin panel unifies them with AI Employee governance.
- **Impersonation with audit + tenant notification** — read-only by default + time-limited + super_admin approval for write + tenant email after. Stripe's "View as customer" is read-only; Intercom's is time-limited but not tenant-notified. MindStack goes further.
- **White-label reseller with revenue share** — Stripe Connect is the closest, but Stripe doesn't white-label the admin portal itself (Stripe keeps its brand). MindStack offers full white-label for resellers.

---

## 2. Target Users — Six Admin Personas

For each persona, the following sections cover: name + role + background + daily tasks + KPIs + permissions + UI they need.

### Persona 1: Super Admin (Rohan, founder/CTO)

- **Role:** `super_admin`
- **Background:** Co-founded MindStack AI in 2024 after 10 years building SaaS at Razorpay + Zoho. Owns 60% equity. Reports to the board quarterly. Daily morning standup with the engineering team at 9 AM IST.
- **Daily tasks:**
  1. 9 AM — Review platform health dashboard (MRR, ARR, churn, query volume, AI cost, error rate, integration status). Red indicators get a Slack ping to engineering.
  2. 9:30 AM — Review pending admin approvals (ASSET promo review queue, billing refunds > ₹10K, feature flag changes affecting all tenants, large bulk operations).
  3. 10 AM — Review audit log for the last 24 hours (filter by high-risk action types: tenant_suspend, refund_issue, flag_change, impersonate, data_export, data_deletion).
  4. 11 AM — Engineering standup — review incidents (SEV1/SEV2), post-mortems, hotfixes needed.
  5. 2 PM — Strategic: review AI Employee ROI across all tenants + decide which roles to invest in.
  6. 4 PM — One-on-one with a different admin persona (rotating: support, billing, compliance, onboarding, engineering).
  7. 5 PM — Weekly compliance review (Mondays): DPDP DSARs processed last week, GST returns filed, CERT-In incidents reported.
- **KPIs:**
  - Platform uptime ≥ 99.9% (SEV1 incidents ≤ 1/quarter)
  - MRR growth ≥ 10% MoM
  - Net churn ≤ 5% (gross churn ≤ 8%)
  - AI cost as % of MRR ≤ 15%
  - Avg admin action audit log completeness = 100%
  - DPDP DSAR TAT ≤ 30 days (0 breaches)
  - CERT-In reporting TAT ≤ 6 hours (0 misses)
- **Permissions:** Full access to every admin section (R + W). Can manage other admin team members (invite, edit role, deactivate, revoke sessions). Approves high-risk operations (tenant suspension, refunds > ₹10K, feature flag global changes, large bulk operations, DPDP data deletion). Reviews audit log. Cannot be deleted by anyone other than themselves (single super_admin at all times — succession plan documented in `/home/z/my-project/docs/super-admin-succession.md`).
- **UI they need:**
  - Super admin dashboard (overview) — `/admin`
  - Approvals queue — `/admin/approvals` (consolidated view of all pending approvals across ASSET, billing, flags, bulk)
  - Audit log — `/admin/audit-log`
  - Team management — `/admin/team`
  - Incidents — `/admin/incidents`
  - Compliance dashboard — `/admin/compliance`

### Persona 2: Support Agent (Priya, L1 support)

- **Role:** `support_agent`
- **Background:** 3 years experience at Freshdesk as L1 support. Joined MindStack 3 months ago. Handles tenant support tickets via chat + email + WhatsApp. Works 9 AM - 6 PM IST, 5 days/week. On-call one weekend per month for SEV3 incidents.
- **Daily tasks:**
  1. 9 AM — Open support ticket inbox. Filter by "assigned to me". Work through new + open + pending tickets in priority order (urgent → high → medium → low).
  2. 10 AM — Acknowledge all new tickets within SLA (urgent: 15 min, high: 1 hour, medium: 4 hours, low: 24 hours). Use canned responses for common issues.
  3. 11 AM — For technical issues: impersonate tenant (read-only, 60-min limit, with reason). Debug what they see. Escalate to engineering if it's a bug (auto-creates Slack #engineering message + GitHub issue).
  4. 2 PM — Resolve tickets. For billing issues, escalate to billing_agent. For compliance issues, escalate to compliance_officer.
  5. 4 PM — Daily CSAT review (yesterday's resolved tickets). Reply to any CSAT < 4.
  6. 5 PM — Update internal KB with new patterns learned today.
- **KPIs:**
  - First response time (FRT) ≤ SLA for 95% of tickets
  - Resolution time (RT) ≤ SLA for 90% of tickets
  - CSAT ≥ 4.5/5
  - Tickets per day ≥ 15
  - Escalation rate ≤ 20% (don't escalate what you can resolve)
  - Canned response usage ≥ 40% (efficiency)
- **Permissions:**
  - Support tickets: R + W (create, assign, resolve, escalate, internal notes, canned responses)
  - Tenants: R (read-only — cannot suspend/cancel/delete)
  - Impersonation: R + W (read-only by default; write mode requires super_admin approval)
  - Audit log: R (own actions only — filter by `adminUserId = me`)
  - Analytics: R (support-specific: ticket volume, SLA, CSAT)
  - Knowledge base: R + W (create/edit articles)
  - Cannot access: billing, feature flags, AI Employee configs, Copilot tools, integrations, compliance, team management
- **UI they need:**
  - Support ticket inbox — `/admin/support` (Kanban view: New → Open → Pending → Resolved → Closed)
  - Ticket detail — `/admin/support/[id]` (conversation thread + internal notes + canned responses + tenant context + SLA timer)
  - Tenant detail (read-only) — `/admin/tenants/[id]` (no action buttons)
  - Impersonation flow (inline in tenant detail) — read-only by default, "Request write access" button → super_admin approval
  - Knowledge base — `/admin/kb`
  - Canned responses (managed within ticket detail)

### Persona 3: Billing Agent (Vikram, finance)

- **Role:** `billing_agent`
- **Background:** 8 years experience at Razorpay as a finance operations specialist. Joined MindStack 6 months ago. Manages subscriptions, refunds, credits, plan changes, prorate, GST invoices, Razorpay configuration, payout reconciliation. Works 10 AM - 7 PM IST (overlap with banking hours).
- **Daily tasks:**
  1. 10 AM — Review billing dashboard (MRR, failed payments, dunning queue, refund requests, credit requests).
  2. 10:30 AM — Process refund requests (review reason, verify with tenant if needed, issue refund up to ₹10K; > ₹10K → super_admin approval).
  3. 11 AM — Process credit requests (review reason, issue credit up to ₹10K; > ₹10K → super_admin approval).
  4. 12 PM — Plan change requests (calculate prorate, change plan, generate credit note or additional invoice).
  5. 2 PM — Razorpay payout reconciliation (export Razorpay settlements CSV → match against `UniversalPayment` rows → flag discrepancies → escalate to engineering).
  6. 3 PM — Trial extension requests (review reason, extend trial up to 14 days; > 14 days → super_admin approval).
  7. 4 PM — GST invoice generation for B2B tenants (verify GSTIN, generate e-invoice via IRP, send to tenant).
  8. 5 PM — Daily MRR report (email to super_admin + Slack #finance).
- **KPIs:**
  - Refund TAT ≤ 7 working days (RBI mandate)
  - Failed payment recovery rate ≥ 60% (dunning effectiveness)
  - Payout reconciliation accuracy = 100% (0 unexplained discrepancies per month)
  - GST invoice TAT ≤ 24 hours
  - MRR accuracy = 100% (no manual adjustments without audit log)
- **Permissions:**
  - Billing: R + W (subscriptions, refunds ≤ ₹10K, credits ≤ ₹10K, plan changes, prorate, trial extension ≤ 14 days)
  - Tenants: R (billing fields only — business info hidden)
  - Razorpay config: R (cannot rotate keys — engineering does)
  - Audit log: R (own actions only)
  - Analytics: R (billing-specific: MRR, ARR, dunning, refunds)
  - Cannot access: support tickets, feature flags, AI Employees, Copilot tools, integrations, compliance, team management, impersonation
- **UI they need:**
  - Billing dashboard — `/admin/billing` (MRR, failed payments, dunning, refund queue, credit queue, reconciliation status)
  - Subscription detail — `/admin/billing/subscriptions/[id]` (plan, add-ons, payment history, upcoming invoice, dunning status, actions: change plan, refund, credit, extend trial)
  - Refund approval — `/admin/billing/refunds` (queue + approve/reject)
  - Reconciliation — `/admin/billing/reconciliation` (Razorpay settlements vs UniversalPayment)

### Persona 4: Onboarding Specialist (Anjali, customer success)

- **Role:** `onboarding_specialist`
- **Background:** 5 years experience at Notion as a customer success manager. Joined MindStack 4 months ago. Helps new tenants complete the 5-step onboarding (name → upload → WhatsApp → widget → test). Works 9 AM - 6 PM IST, 5 days/week.
- **Daily tasks:**
  1. 9 AM — Review onboarding dashboard (tenants with profileComplete=false, sorted by signup date).
  2. 9:30 AM — Send reminder emails/WhatsApp to tenants stuck at Step 2 (upload) for > 24 hours.
  3. 10 AM — Call tenants stuck at Step 3 (WhatsApp) for > 48 hours (log call in onboarding checklist).
  4. 11 AM — Complete Step 4 (widget) on tenant's behalf (with consent) — install widget on their website.
  5. 2 PM — Onboarding funnel analytics review (conversion rate per step, avg time per step, drop-off points). Identify friction → propose UX improvement to engineering.
  6. 3 PM — Assign new signups to specialists (round-robin or by vertical — coaching specialist, restaurant specialist, etc.).
  7. 4 PM — Update onboarding playbook in KB based on patterns learned.
- **KPIs:**
  - Trial-to-paid conversion rate ≥ 25% (industry benchmark: 15-25% for B2B SaaS)
  - Onboarding completion rate (Step 5) ≥ 60% within 14 days
  - Time-to-first-value (Step 3 — WhatsApp connected) ≤ 3 days
  - Drop-off rate at Step 2 ≤ 30%
  - Customer satisfaction with onboarding (CSAT) ≥ 4.5/5
- **Permissions:**
  - Onboarding: R + W (list, assign, remind, complete-on-behalf)
  - Tenants: R (onboarding fields only — billing hidden)
  - Impersonation: R + W (read-only by default; write mode for completing steps on tenant's behalf — super_admin approval required)
  - Audit log: R (own actions only)
  - Analytics: R (onboarding-specific: funnel, completion rate, time-per-step)
  - Knowledge base: R + W (onboarding playbooks)
  - Cannot access: billing, support tickets (different queue), feature flags, AI Employees, Copilot tools, integrations, compliance, team management
- **UI they need:**
  - Onboarding dashboard — `/admin/onboarding` (tenant list with completion %, last activity, assigned specialist)
  - Tenant onboarding detail — `/admin/onboarding/[tenantId]` (5-step checklist, last activity, assigned specialist, actions: remind, call, complete-on-behalf)
  - Funnel analytics — `/admin/analytics/funnel` (filter: onboarding funnel)

### Persona 5: Compliance Officer (Suresh, legal/security)

- **Role:** `compliance_officer`
- **Background:** 12 years experience as a DPO (Data Protection Officer) at a large Indian fintech. Joined MindStack 2 months ago. Handles DPDP/privacy data export + deletion, GST compliance, audit log review, security incident response (CERT-In 6-hour reporting). Reports to super_admin + the board.
- **Daily tasks:**
  1. 9 AM — Review DPDP DSAR queue (filter by status: pending, due-by ≤ 7 days). Process pending DSARs.
  2. 10 AM — Review security incident log (failed logins, suspicious IP, rate-limit hits, PII access).
  3. 11 AM — Review audit log for high-risk actions (filter by actionType: tenant_suspend, refund_issue, data_export, data_deletion, impersonate).
  4. 12 PM — GST compliance: verify GSTR-1/3B/9 filing status. Generate GST invoices for B2B tenants.
  5. 2 PM — DPDP data export/deletion: process DSARs (gather tenant data → zip → secure link OR soft delete → 30-day grace → hard delete).
  6. 3 PM — CERT-In compliance: review incident register. If any cyber incident in the last 24 hours, verify 6-hour reporting was done.
  7. 4 PM — Weekly compliance report (Mondays): DSARs, GST, CERT-In, RBI refunds, TRAI DLT — email to super_admin + board.
- **KPIs:**
  - DPDP DSAR TAT ≤ 30 days (0 breaches)
  - DPDP data breach notification TAT ≤ 72 hours (0 misses)
  - CERT-In incident reporting TAT ≤ 6 hours (0 misses)
  - GST return filing on time = 100%
  - RBI refund TAT ≤ 7 days = 100%
  - TRAI DLT template approval rate ≥ 95%
  - Audit log retention compliance = 100% (7 years financial, 3 years general)
- **Permissions:**
  - Compliance: R + W (DSARs, data export, data deletion, GST returns, CERT-In reports, audit log review)
  - Tenants: R (read-only — for DSAR processing)
  - Audit log: R (all admin actions — not just own)
  - Incidents: R + W (create, acknowledge, resolve, post-mortem)
  - Cannot access: billing (read-only of refund queue for RBI TAT tracking), support tickets, feature flags, AI Employees, Copilot tools, integrations, onboarding, team management
- **UI they need:**
  - Compliance dashboard — `/admin/compliance` (DSAR queue, GST status, CERT-In status, RBI refund TAT, TRAI DLT)
  - DSAR detail — `/admin/compliance/dsar/[id]` (process: gather → zip → secure link OR soft delete → 30-day grace → hard delete)
  - Audit log — `/admin/audit-log` (all admin actions, filter by high-risk types)
  - Incidents — `/admin/incidents` (with 6-hour CERT-In timer)
  - Reports — `/admin/reports` (regulatory: GST, CERT-In, DPDP annual, RBI, TRAI)

### Persona 6: Engineering / DevOps (Karan)

- **Role:** `engineering`
- **Background:** 7 years experience as a senior engineer at Zoho + Freshworks. Joined MindStack 1 year ago. Monitors platform health, manages feature flags, deploys hotfixes, manages integrations (webhook URLs + secrets), rotates API keys. On-call one week per month for SEV1/SEV2 incidents.
- **Daily tasks:**
  1. 9 AM — Review platform health dashboard (error rates, latency, queue depth, AI cost). Red indicators → investigate.
  2. 9:30 AM — Review integration health (WhatsApp/Instagram/Razorpay/Firebase/Google Maps/Porter/ONDC/IRP/ABHA — uptime + error rate + last incident).
  3. 10 AM — Deploy hotfixes (review PRs, merge, deploy to staging, smoke test, deploy to prod).
  4. 11 AM — Feature flag management (gradual rollout: 5% → 25% → 50% → 100%, kill switch if needed).
  5. 2 PM — Rotate API keys (Razorpay, WhatsApp, Instagram, Firebase, Google Maps, Porter, ONDC, IRP, ABHA — quarterly rotation).
  6. 3 PM — Test webhooks (send test event, verify delivery, check delivery log).
  7. 4 PM — AI cost optimisation (review per-tool cost, per-AI Employee cost, per-tenant cost → propose optimisations).
  8. 5 PM — Daily engineering report (deploys, hotfixes, incidents, on-call handover).
- **KPIs:**
  - Platform uptime ≥ 99.9%
  - Error rate (5xx) ≤ 0.1%
  - Latency p95 ≤ 500ms for API routes
  - AI cost as % of MRR ≤ 15%
  - Feature flag rollback time ≤ 5 minutes (kill switch)
  - API key rotation TAT ≤ 7 days of expiry
  - Integration outage TAT ≤ 30 minutes (detection → acknowledgement)
- **Permissions:**
  - Feature flags: R + W (CRUD, per-tenant override, gradual rollout, kill switch, A/B)
  - Integrations: R + W (rotate keys, test webhooks, disable integration, delivery log)
  - AI Employees: R + W (config overrides, version management, tick monitor)
  - Copilot tools: R + W (enable/disable, examples, description, health)
  - Analytics: R (error rate, latency, AI cost, integration health)
  - Incidents: R + W (create, acknowledge, resolve, post-mortem)
  - Audit log: R (all admin actions)
  - Tenants: R (masked PII — phone/email masked unless explicitly unmasked with reason + audit)
  - Cannot access: billing (read-only of MRR for AI cost calculation), support tickets, compliance, onboarding, team management, impersonation
- **UI they need:**
  - Platform health dashboard — `/admin` (same as super_admin but focused on engineering metrics)
  - Feature flags — `/admin/feature-flags`
  - Integrations — `/admin/integrations`
  - AI Employees admin — `/admin/ai-employees`
  - Copilot tools admin — `/admin/copilot-tools`
  - Incidents — `/admin/incidents`
  - Audit log — `/admin/audit-log`

---

## 3. Functional Requirements (20 sections, each with 5-10 features)

### 3.1 Super Admin Dashboard (platform-wide overview)

The super admin dashboard at `/admin` is the first screen every admin sees after login. It's a real-time, role-aware overview of the entire MindStack AI platform. Different personas see different cards (see RBAC matrix §4.5).

**Features:**

1. **Real-time MRR + ARR + churn + trial-to-paid conversion** — top-of-page 3 stat cards. MRR updates every 5 minutes (read from `Subscription` + `TenantPaymentConfig`). ARR = MRR × 12. Churn = (cancelled tenants in last 30 days) / (active tenants 30 days ago). Trial-to-paid conversion = (tenants who switched from `status="trialing"` to `status="active"` in last 30 days) / (tenants whose trial ended in last 30 days). Click any card → drill-down page.

2. **Active tenants by business vertical** — pie chart. Verticals: restaurant, medical_store, retail, salon, real_estate, electronics, auto_service, travel, agency, msme, coaching, other. Click a slice → tenant list filtered by that vertical.

3. **Query volume by channel (Website/WhatsApp/Instagram/SMS/Email)** — last 24h / 7d / 30d toggle. Stacked bar chart by day. Click a bar → conversation list filtered by channel + date.

4. **AI cost breakdown (LLM + WhatsApp + Razorpay) by tenant + by AI Employee role + by Copilot tool** — 3 donut charts. Click a segment → drill-down to per-tenant / per-role / per-tool cost detail. **Data source:** `AiActionLog` (need to add `llmCostInr`, `whatsappCostInr`, `razorpayCostInr` fields — see §4.1 new models) + `CoachAiPaper.llmCostInr` + `CopilotTenantBudget` + `UniversalPayment.method="razorpay"`.

5. **Error rate (5xx + 4xx) by API route** — line chart, last 24 hours, 5-min buckets. Top 10 error endpoints listed below. Click → route detail (error messages, stack traces from dev.log).

6. **Top 10 tenants by query volume + by MRR + by AI cost** — 3 leaderboards. Click a tenant → tenant detail page (`/admin/tenants/[id]`).

7. **Recent signups (last 7 days) + recent cancellations** — 2 lists. Each row: tenant name, businessType, planTier, signupDate, onboarding completion %, assigned specialist. Click → tenant detail.

8. **Platform health alerts (integration status)** — list of 11 integrations (Razorpay, WhatsApp Business API, Instagram, Firebase, Google Maps, Porter, ONDC, IRP, ABHA, POS connectors, generic Webhook) with status (up/degraded/down) + last check time + last incident time. Red indicator → click → integration detail page (`/admin/integrations/[name]`).

9. **Active AI Employee ticks in the last hour** — count + list of 10 most recent ticks (roleId, tenant name, actionType, status, duration). Click → AI Employee admin page (`/admin/ai-employees`).

10. **Pending admin approvals** — consolidated queue: ASSET promo review queue + billing refunds > ₹10K + feature flag global changes + large bulk operations. Each row: type, target, requested by, requested at, approve/reject buttons. Approve/reject → audit log + notify requester.

**Acceptance criteria:**
- Dashboard loads in < 2 seconds (all data pre-aggregated in `TenantHealthMetric` model, refreshed every 5 minutes via cron).
- All 10 cards are RBAC-aware (support_agent sees only support-relevant cards; billing_agent sees only billing-relevant cards).
- Every card has a drill-down to a detail page.
- Real-time updates via WebSocket (optional for v1; polling every 5 min is acceptable).

### 3.2 Tenant Management

The tenant management page at `/admin/tenants` lists all tenants in the platform with search + filters. Per-tenant detail at `/admin/tenants/[id]`.

**Features:**

1. **List all tenants with search + filters** — table with columns: name, businessType, planTier, status, profileComplete, signupDate, lastLogin, MRR, queryVolume30d, aiCost30d. Filters: businessType (12 options), planTier (5+4), status (active|suspended|cancelled|trialing), profileComplete (true|false), signupDate range, lastLogin range. Search: name, email, phone, city, GSTIN. Pagination: 50/page. Export: CSV.

2. **Per-tenant detail view** — `/admin/tenants/[id]` with 8 sections:
   - **Business info** — name, businessType, customSector, subType (for medical_store + msme), city, state, GSTIN, legalName, PAN, gstScheme, gstConfigJson.
   - **Plan + usage** — planTier, add-ons, currentPeriodEnd, trialEndsAt, queryCountMonth vs queryLimit, documentCount vs documentLimit, channelCount vs channelLimit, teamSeats vs teamSeatsLimit, aiUsage vs aiUsageLimit, assetPromoSendCount vs limit.
   - **Team members** — list of `User` rows for this tenant (name, email, role, scope, lastLogin, isActive). Read-only for admin (the tenant's owner manages their own team).
   - **Integrations** — which integrations are connected (Razorpay, WhatsApp, Instagram, Firebase, Google Maps, Porter, ONDC, IRP, ABHA, POS). Per integration: status, last sync, error count, config details (masked).
   - **AI Employees** — which roles are active (R1-R7). Per role: enabled, last tick at, total proposals, approval rate, total cost, total savings, ROI multiple. Link to per-tenant AI Employee config overrides.
   - **ASSET promotions** — list of promos by this tenant. Per promo: title, status, scheduledAt, reach, conversion, cost. Trusted/suspended status with toggle (super_admin only).
   - **Support tickets** — list of tickets for this tenant. Per ticket: subject, status, priority, assignedTo, SLA. Link to ticket detail.
   - **Audit log** — list of admin actions targeting this tenant. Per action: adminUser, actionType, reason, timestamp. Filter by actionType.

3. **Tenant actions** (RBAC-gated):
   - **Suspend** (super_admin only) — modal: reason, confirmation. Sets `Tenant.status="suspended"`. All API routes return 403 for this tenant. Audit log. Email + WhatsApp notification to tenant's owner.
   - **Reactivate** (super_admin only) — sets `Tenant.status="active"`. Audit log. Email to tenant's owner.
   - **Cancel** (super_admin only) — modal: reason, data retention period (30/60/90 days), confirmation. Sets `Tenant.status="cancelled"`. After retention period, auto-delete (DPDP-compliant). Audit log. Email to tenant's owner.
   - **Impersonate** (super_admin + support_agent + onboarding_specialist) — modal: reason, duration (15/30/60 min), write-mode (super_admin approval required). Creates `ImpersonationSession` with time-limited JWT. Audit log. Tenant emailed after session ends.
   - **Delete** (super_admin only, DPDP-compliant) — modal: reason, data export first (mandatory), 30-day grace period, confirmation. Creates `DataDeletionRequest`. After grace period, cascade delete across all 411 models (scoped by tenantId). Audit log. Email to tenant's owner + compliance officer.

4. **Tenant health metrics** — `TenantHealthMetric` model (new) snapshots every 5 minutes: queryVolume24h, errorRate24h, aiCost24h, lastLogin, integrationStatus (JSON), onboardingCompletion. Displayed as a sparkline on the tenant list + as a chart on the detail page.

5. **Tenant onboarding checklist** — 5 steps + completion %. Per step: status (done/pending), last activity, assigned specialist. Actions: send reminder, call tenant, complete step on behalf (with consent).

6. **Tenant feature flags** — list of `FeatureFlagOverride` for this tenant. Per flag: slug, enabled (global default), enabled (this tenant's override), reason, last changed by. Actions: create override, edit override, delete override. Audit log.

7. **Tenant AI budget** — `CopilotTenantBudget` CRUD. Fields: budgetInr, remainingBudgetInr, resetPeriod (monthly), over-budget action (warn/block/upgrade). Actions: edit budget, reset, add funds. Audit log.

8. **Tenant whitelabel settings** — `CoachWhiteLabelSetting` for coaching vertical OR generic `TenantWhiteLabel` (new in Phase 4). Per-tenant branding for the admin portal — different from the coaching white-label.

**Acceptance criteria:**
- List loads in < 3 seconds for 1 000 tenants.
- Detail page loads in < 2 seconds.
- All actions are RBAC-gated (see §4.5 matrix).
- All actions are audit-logged (adminUserId, actionType, targetTenantId, reason, IP, userAgent).
- Suspend/cancel/delete send email + WhatsApp notifications to the tenant's owner.
- Impersonation creates a time-limited JWT (max 60 min) + audit log + tenant notification after session ends.

### 3.3 Team Management (MindStack internal team, NOT tenant teams)

The team management page at `/admin/team` lists all MindStack internal team members (`AdminUser` model — separate from tenant `User` model).

**Features:**

1. **List all admin team members** — table: name, email, role, scope (sections + verticals), isActive, lastLogin, createdAt, invitedBy. Filters: role (7 options), isActive (true|false), lastLogin range. Search: name, email. Pagination: 50/page.

2. **Roles** (7 options — see §4.5 RBAC matrix):
   - `super_admin` — full access + manage other admins
   - `admin` — read access to everything + write to support + ASSET + KB
   - `support_agent` — support tickets + impersonation (read-only) + KB
   - `billing_agent` — billing + subscriptions + refunds ≤ ₹10K + reconciliation
   - `onboarding_specialist` — onboarding + impersonation (read-only for completing steps) + KB
   - `compliance_officer` — compliance + audit log + incidents
   - `engineering` — feature flags + integrations + AI Employees + Copilot tools + incidents + audit log

3. **Permissions matrix** — documented as a table (see §4.5). Per role: read/write/none for each admin section. The matrix is enforced via `AdminRole.permissions` (JSON) + `AdminPermission` model (granular permissions like `tenant.suspend`, `refund.issue`, `flag.change`, `impersonate`, `data.export`).

4. **Invite new team member** — modal: email, role, scope (sections + verticals), personal note. Sends `TeamInvite` (reuse existing model) with admin-specific fields. Accept flow: click invite link → set password (12+ chars + 1 uppercase + 1 number + 1 symbol + not in breach DB) → 2FA setup (TOTP via Google Authenticator) → first login.

5. **Edit team member** — modal: role, scope, availability (available|away), isActive. Cannot edit own role (prevent privilege escalation). Cannot deactivate the last super_admin (succession plan).

6. **Deactivate team member** — modal: reason, confirmation. Sets `AdminUser.isActive=false` + `tokensInvalidAt=now` (instant session revocation). Audit log. Email to the deactivated member.

7. **Revoke all sessions for a team member** — sets `AdminUser.tokensInvalidAt=now`. All JWTs issued before this timestamp become invalid. Audit log.

8. **Team activity log** — `/admin/team/activity` — list of admin actions by team members. Filter by adminUserId, actionType, date range. Same as audit log but filtered to team management actions (invite, role change, deactivate, session revoke).

9. **Team availability for round-robin support ticket assignment** — each admin has `availability` (available|away). Support ticket round-robin only assigns to `availability="available"` + role in (`support_agent`, `admin`). Toggle on the team list.

**Acceptance criteria:**
- All role changes are audit-logged.
- 2FA is mandatory for super_admin + billing_agent + compliance_officer.
- Password policy enforced (12+ chars + 1 upper + 1 number + 1 symbol + not in breach DB).
- IP allowlist configurable per role (super_admin can configure IP ranges for billing_agent + compliance_officer).
- Session timeout: 8 hours active + 30 min idle.
- Instant session revocation via `tokensInvalidAt`.

### 3.4 Support Ticketing

The support ticketing page at `/admin/support` is the L1 support inbox. Per-ticket detail at `/admin/support/[id]`.

**Features:**

1. **Unified inbox for tenant support requests** — sources: in-app chat (tenant clicks "Help" in their dashboard), email (support@mindstack.ai via Mailgun/SendGrid webhook), WhatsApp (tenant sends message to MindStack support number via WhatsApp Business API), phone-call-log (support agent manually logs a call). All sources create a `SupportTicket` row.

2. **Ticket fields:**
   - `subject` (short title)
   - `body` (initial message from tenant)
   - `tenantId` (linked tenant)
   - `priority` (low|medium|high|urgent) — auto-set by keywords (urgent: "down", "broken", "refund now"; high: "broken", "error"; medium: default; low: "question", "how-to")
   - `category` (billing|technical|onboarding|feature-request|complaint|other) — auto-classified by LLM (use `createChatWithRetry` with a simple classification prompt)
   - `assignedTo` (AdminUser.id — auto-assigned via round-robin)
   - `status` (new|open|pending|resolved|closed) — workflow: new → open (assigned) → pending (waiting for tenant) → resolved (agent marked resolved) → closed (tenant confirmed or 7 days auto-close)
   - `slaResponseBy` (urgent: 15 min, high: 1 hour, medium: 4 hours, low: 24 hours)
   - `slaResolveBy` (urgent: 4 hours, high: 24 hours, medium: 72 hours, low: 168 hours)
   - `firstResponseAt` (when agent first replies)
   - `resolvedAt` (when agent marks resolved)
   - `csatScore` (1-5, sent 24 hours after resolution)
   - `source` (in_app|email|whatsapp|phone)
   - `tagsJson` (free-form tags for analytics)

3. **Round-robin assignment** — when a new ticket arrives, auto-assign to the next available agent in the round-robin queue (filter by role in `support_agent` + `admin` + `availability="available"`). If no available agent, escalate to super_admin.

4. **Ticket conversation thread** — `SupportTicketMessage` rows. Per message: fromAdminId (nullable), fromTenantUserId (nullable), body (markdown), attachmentsJson (file URLs), isInternal (Boolean — private to admin team), createdAt. UI: thread view with attachments + internal notes highlighted differently.

5. **Internal notes (private)** — `isInternal=true` messages visible only to admin team. Used for context handover between agents, escalation notes, "I tried X and it didn't work" notes.

6. **Escalation to engineering** — button on ticket detail: "Escalate to engineering". Auto-creates Slack message in #engineering channel (via Slack webhook) with ticket context + auto-creates GitHub issue (via GitHub API). Ticket status → "pending" with internal note "Escalated to engineering — see Slack #engineering + GitHub issue #N".

7. **SLA tracking** — every ticket has SLA timer (response + resolution). UI: countdown timer on ticket detail (green > 50% remaining, amber 20-50%, red < 20% or breached). Daily SLA report (auto-email to support_agent + super_admin).

8. **Ticket analytics** — `/admin/support/analytics` — avg response time, avg resolution time, CSAT, tickets per agent, tickets per category, tickets per source, SLA breach rate. Time range filter. Export CSV.

9. **Canned responses (templated replies)** — `CannedResponse` model. Per canned response: title, body (markdown with placeholders like {tenant.name}, {ticket.subject}), category, createdBy, createdAt. UI: "Insert canned response" dropdown in ticket reply box. Search by title/category.

10. **Knowledge base integration** — link tickets to KB articles. UI: "Link KB article" button on ticket detail. Auto-suggest KB articles based on ticket subject/body (simple BM25 search across `KnowledgeArticle` model).

11. **CSAT survey** — auto-sent 24 hours after ticket resolution. Email + in-app notification to the tenant: "How did we do? [1-5 stars]". `csatScore` updated on ticket. CSAT < 4 → auto-notify the assigned agent + super_admin.

**Acceptance criteria:**
- Inbox loads in < 2 seconds for 1 000 open tickets.
- Round-robin assignment completes in < 5 seconds of ticket creation.
- SLA timers update in real-time (polling every 1 min).
- All ticket actions (create, assign, resolve, escalate) are audit-logged.
- CSAT response rate ≥ 30% (industry benchmark).

### 3.5 Billing + Subscription Management

The billing management page at `/admin/billing` is the billing agent's dashboard. Per-subscription detail at `/admin/billing/subscriptions/[id]`.

**Features:**

1. **List all subscriptions with filters** — table: tenant name, planTier, add-ons, status (active|trialing|past_due|cancelled), MRR, currentPeriodEnd, trialEndsAt, dunningStatus, paymentMethod (UPI AutoPay|card|netbanking), failedPayments count. Filters: planTier (5+4), status, MRR range, trialEndsAt range, dunningStatus. Export CSV.

2. **Per-subscription detail view** — `/admin/billing/subscriptions/[id]`:
   - **Plan + add-ons** — current plan, add-ons, monthly amount, annual amount, next renewal date.
   - **Payment history** — list of `UniversalPayment` rows for this subscription. Per payment: date, amount, method, status (captured|failed|refunded), razorpayPaymentId, invoice URL.
   - **Upcoming invoice** — preview of next renewal invoice (plan + add-ons + taxes).
   - **Dunning status** — if past_due: failed payment attempts, retry schedule (Razorpay smart retries), next retry date, dunning emails sent.
   - **Actions** (RBAC-gated):
     - **Change plan** (billing_agent) — modal: new plan, prorate calculation (credit for unused time on old plan + charge for remaining time on new plan), confirmation. Updates `Subscription.planTier`. Creates credit note + additional `UniversalInvoice` for the prorate. Audit log. Email to tenant.
     - **Cancel** (billing_agent) — modal: reason, immediate vs end-of-period, confirmation. Updates `Subscription.status="cancelled"`. Audit log. Email to tenant.
     - **Refund** (billing_agent ≤ ₹10K, super_admin > ₹10K) — modal: amount (full/partial), reason, confirmation. Calls `razorpay-service.refund()`. Creates `BillingAdjustment` row (status: pending → approved → executed). Creates credit note `UniversalInvoice`. Updates `UniversalPayment.status="refunded"`. Audit log. Email to tenant.
     - **Issue credit** (billing_agent ≤ ₹10K, super_admin > ₹10K) — modal: amount, reason, expiry (default 90 days), confirmation. Creates `BillingAdjustment` row. Creates a credit `UniversalInvoice` (negative amount). Applied to next renewal. Audit log. Email to tenant.
     - **Waive invoice** (super_admin only) — modal: invoiceId, reason, confirmation. Marks `UniversalInvoice.status="waived"`. Audit log. Email to tenant.
     - **Extend trial** (billing_agent ≤ 14 days, super_admin > 14 days) — modal: extension days, reason, confirmation. Updates `Subscription.trialEndsAt`. Audit log. Email to tenant.

3. **Razorpay configuration** — global keys (encrypted in env vars) + per-tenant keys (`TenantPaymentConfig` model). UI: list of tenants with Razorpay connected. Per tenant: keyIdEncrypted (masked), keySecretEncrypted (masked), status (active|expired|revoked), last webhook received. Actions: rotate keys (engineering only), disconnect (super_admin only), test webhook (engineering only).

4. **Razorpay webhook URL + secret management** — display webhook URL (e.g. `https://api.mindstack.ai/api/v1/razorpay/webhook`), webhook secret (masked, rotate button). Webhook delivery log: last 100 webhooks with status (200/4xx/5xx), response time, retry history.

5. **Payout reconciliation** — `/admin/billing/reconciliation` — monthly view. Razorpay settlements CSV import → match against `UniversalPayment` rows. Discrepancies flagged: missing in Razorpay (tenant paid but Razorpay didn't settle), missing in MindStack (Razorpay settled but no `UniversalPayment` row), amount mismatch. Auto-create reconciliation report. Export CSV.

6. **GST invoices for the SaaS itself** — for B2B tenants with GSTIN, generate e-invoice via IRP. Per invoice: tenant, amount, GST (CGST+SGST or IGST), HSN 998314, IRN, QR code, PDF. Auto-send to tenant's billing email. Monthly GSTR-1 export (for MindStack's own GST return filing).

7. **Add-on catalog management** — `/admin/billing/add-ons` — list of add-ons (Extra 10K queries, Extra 5GB storage, Extra AI Employee role, etc.). Per add-on: name, description, price, status (active|archived), createdAt. Actions: create, edit, archive. Audit log.

8. **Dunning management** — `/admin/billing/dunning` — list of subscriptions in `past_due` status. Per subscription: tenant, failed payment count, next retry date, dunning emails sent, last dunning action. Actions: retry now (manual), mark as paid (super_admin only — for offline payments), cancel subscription. Auto-retry via Razorpay smart retries (1, 3, 5, 7 days after failure).

9. **MRR/ARR cohort analysis** — `/admin/billing/cohorts` — monthly cohorts. Per cohort: new MRR, expansion MRR (existing tenants upgrading), churned MRR (cancellations), reactivation MRR (returning tenants), net new MRR. Chart: stacked bar by month. Export CSV.

**Acceptance criteria:**
- All billing actions (change plan, refund, credit, waive, extend trial) are RBAC-gated + audit-logged.
- Refund TAT ≤ 7 working days (RBI mandate).
- Failed payment recovery rate ≥ 60% (dunning effectiveness).
- Payout reconciliation accuracy = 100% (0 unexplained discrepancies per month).
- GST invoice TAT ≤ 24 hours.

### 3.6 AI Employee Management (cross-tenant view)

The AI Employee admin page at `/admin/ai-employees` is the engineering + super_admin dashboard for AI Employee governance.

**Features:**

1. **List all AI Employees across all tenants** — table: roleId (R1-R7), roleName, tenant name, enabled (true|false), last tick at, total proposals (30d), approval rate, total cost (30d), total savings (30d), ROI multiple. Filters: role (7), enabled (true|false), vertical (12), tenant. Search: tenant name.

2. **Per-employee ROI dashboard** — `/admin/ai-employees/[roleId]/[tenantId]`:
   - **Cost vs savings vs multiple, by tenant + by role + by action type** — 3 donut charts + 1 bar chart.
   - **Tick history** — last 100 ticks for this role + tenant. Per tick: command, startedAt, duration, result, errors.
   - **Config** — `AiEmployeeRoleConfig` for this tenant + role. Fields: enabled, commandTemplate, persona, tools subset, autonomy per tool, triggers. Actions: edit config (engineering only). Audit log.
   - **Learning loop health** — approval rate trend (30d), rejection reasons (top 5), AVOID examples (from `TenantToolOverride.customExamples`). Link to `CopilotLearningPair` rows for this tenant.
   - **Budget enforcement** — `CopilotTenantBudget` for this tenant. Fields: budgetInr, remainingBudgetInr, resetPeriod, over-budget action. Actions: edit budget (super_admin only), reset, add funds. Audit log.
   - **Supervisor logs** — PII redactions (count by field: phone, email, Aadhaar, PAN, GSTIN, UPI), budget blocks, authority blocks. Last 100 supervisor interventions.
   - **Role-toggle history** — who enabled/disabled this role when. Read from `AdminAuditLog` filtered by `actionType="ai_employee_toggle"`.

3. **AI Employee version management** — `/admin/ai-employees/versions` — list of planner model versions (e.g. `glm-4-flash` → `glm-4.5-flash`). Per version: tenants on this version, success rate, avg duration, avg cost. Actions: upgrade all tenants to new version (gradual: 5% → 25% → 50% → 100% with kill switch). Audit log.

4. **AI Employee tick monitor (live view)** — `/admin/ai-employees/ticks/live` — WebSocket-based live view of ticks running across all tenants. Per tick: tenant, role, command, startedAt, status (running/succeeded/failed), duration. Auto-refresh every 2 seconds. Filter by tenant, role, status.

5. **AI Employee config overrides** — per-tenant: change autonomy for a specific tool (e.g. `coaching.mark_attendance` from "auto" to "approve"), change commandTemplate, change persona. Stored in `AiEmployeeRoleConfig` (existing model). UI: tree view of role → tenant → config. Edit inline. Audit log.

6. **AI Employee learning loop health (across tenants)** — `/admin/ai-employees/learning` — approval rates by role (R1-R7), rejection patterns (top 10 rejected action types), `CopilotLearningPair` rows (preferred vs rejected text + score delta). Per pair: tenant, role, rejectedText, preferredText, scoreDelta, status (pending|applied|discarded), appliedToOverrideId. Actions: apply (update `TenantToolOverride.customExamples`), discard. Audit log.

7. **AI Employee budget enforcement** — per-tenant `CopilotTenantBudget` overview. Per tenant: budgetInr, remainingBudgetInr, % used, over-budget action (warn/block/upgrade), last reset. Filter by % used (> 80%, > 100%). Actions: bulk reset for all tenants (super_admin only), bulk add funds. Audit log.

**Acceptance criteria:**
- ROI dashboard loads in < 3 seconds (pre-aggregated in `TenantHealthMetric` every 5 min).
- Live tick monitor updates in < 2 seconds (WebSocket).
- All config changes are audit-logged.
- Budget enforcement is enforced at the LLM call site (existing `trackAiUsage` + `checkBudget` from Coaching ERP Phase 3 audit fix).

### 3.7 Copilot Tool Catalogue Management

The Copilot tool admin page at `/admin/copilot-tools` is the engineering + super_admin dashboard for the 1 652-tool catalogue.

**Features:**

1. **List all 1 652 Copilot tools** — table: slug, name, vertical, destructive, requiresConfirmation, enabled, callCount30d, successRate30d, avgDuration30d, avgCost30d, errorRate30d. Filters: vertical (12 + null for cross-vertical), destructive (true|false), requiresConfirmation (true|false), enabled (true|false). Search: slug, name, description. Pagination: 100/page.

2. **Per-tool detail** — `/admin/copilot-tools/[slug]`:
   - **Schema** — `inputSchema` + `outputSchema` (JSON Schema). Editable (engineering only). Validation: must be valid JSON Schema.
   - **Examples** — `examples` (JSON array of few-shot input→output traces). Editable. Add example, edit example, delete example. Audit log.
   - **Description** — `description` (LLM-facing, steers planner selection). Editable. Character count + "test selection" button (mock a planner call with the new description + verify the tool is selected).
   - **handlerRef** — `handlerRef` (e.g. `service:coaching-erp/exam-service.createExam`). Read-only (engineering changes via code).
   - **method** — POST/GET/service/terminal. Read-only.
   - **destructive** + **requiresConfirmation** — editable (engineering only). Audit log.
   - **costEstimate** — integer (1-5, used by planner for cost-aware routing). Editable.
   - **rbacRoles** — CSV of allowed roles (null = everyone). Editable (super_admin only). Audit log.
   - **Edges** — `edgesFrom` (prerequisite tools — this tool requires them first) + `edgesTo` (this tool is a prerequisite for those). Visualise as a graph. Editable (engineering only). Audit log.
   - **Per-tenant overrides** — `TenantToolOverride` rows for this tool. Per override: tenant, enabled (null = use global), customExamples, customDescription. Actions: create override, edit override, delete override. Audit log.
   - **Health** — callCount30d, successRate30d, avgDuration30d, avgCost30d, errorRate30d, top 5 error messages. Chart: calls per day (30d). Per-tenant health: top 10 tenants by call count.

3. **Tool actions:**
   - **Enable/disable globally** — toggle on the tool list. Sets `CopilotTool.enabled`. Audit log. Confirmation modal for disable (warns affected tenants count).
   - **Enable/disable per tenant** — `TenantToolOverride.enabled`. Audit log.
   - **Edit examples** — improve few-shot learning. Audit log.
   - **Edit description** — steer planner selection. Audit log.
   - **Version management** — new tool version → gradual rollout (5% → 25% → 50% → 100%) → full rollout. Per version: tenants on this version, success rate, avg duration, avg cost. Kill switch (instant revert to previous version).

4. **Tool health** — `/admin/copilot-tools/health` — overview: total calls 30d, avg success rate, avg duration, avg cost, top 10 tools by call count, top 10 tools by error rate, top 10 tools by cost. Filter by vertical. Export CSV.

5. **Tool RBAC** — `/admin/copilot-tools/rbac` — matrix of tools × roles (R1-R7). Per cell: allowed (true|false). Editable (super_admin only). Audit log.

6. **Tool edge management** — `/admin/copilot-tools/edges` — graph view of all prerequisite chains. Per edge: from tool, to tool, edge type (prerequisite|produces|consumes). Editable (engineering only). Audit log.

**Acceptance criteria:**
- Tool list loads in < 3 seconds for 1 652 tools (paginated).
- Tool detail loads in < 2 seconds.
- All edits are audit-logged.
- Tool disable warns affected tenants count (query `TenantToolOverride` + count where this tool is enabled).
- Version management supports gradual rollout with kill switch.

### 3.8 ASSET Promotion Review Queue

The ASSET promo admin page at `/admin/asset-promos` is the admin + compliance officer dashboard for reviewing paid promotions.

**Features:**

1. **List all pending ASSET promotions** — table: tenant, title, audienceType, channel, scheduledAt, estimatedReach, estimatedCost, status (pending|reviewing|approved|rejected|reported), createdAt. Filters: status, vertical, category (medical|finance|political|other), createdAt range. Search: tenant name, title, body. Pagination: 50/page.

2. **Per-promo detail** — `/admin/asset-promos/[id]`:
   - **Tenant** — name, businessType, planTier, assetPromoTrusted (true|false), assetPromoSuspended (true|false), past promo count, past promo compliance rate.
   - **Audience** — audienceType (all|segment|individual), audienceCriteria (JSON), estimatedReach.
   - **Message** — title, body, CTA, CTA URL, media URLs.
   - **Schedule** — scheduledAt, expiresAt.
   - **Estimated cost** — per-message cost × estimated reach.
   - **Compliance review** — for regulated categories (medical, finance, political), compliance officer approval required. UI: compliance badge + "Approve" / "Reject" buttons for compliance officer.
   - **Review actions:** approve (with optional feedback), reject (with reason), request changes (with feedback).
   - **Trusted-tenant fast lane** — if `Tenant.assetPromoTrusted=true`, promo is auto-approved (skip review). UI shows "Trusted tenant — auto-approved" badge.
   - **Suspension management** — if 10+ reports in 7 days, set `Tenant.assetPromoSuspended=true`. UI: "Suspend tenant from ASSET" button (super_admin only).

3. **Trusted-tenant fast lane** — `/admin/asset-promos/trusted` — list of tenants with `assetPromoTrusted=true`. Per tenant: trust date, past promo count, complaint count, compliance rate. Actions: revoke trust (super_admin only — sets `assetPromoTrusted=false`). Audit log.

4. **Suspension management** — `/admin/asset-promos/suspended` — list of tenants with `assetPromoSuspended=true`. Per tenant: suspension date, reason, report count. Actions: reinstate (super_admin only — sets `assetPromoSuspended=false`). Audit log.

5. **Reported promotions queue** — `/admin/asset-promos/reports` — list of promos reported by users. Per report: promo, reporter (tenant + user), reason, reportedAt. Actions: review (go to promo detail), dismiss report, take action (suspend promo + suspend tenant from ASSET).

6. **Promotion analytics** — `/admin/asset-promos/analytics` — avg reach, avg conversion, avg cost per promo, by vertical. Time range filter. Export CSV.

7. **Compliance review** — for promos mentioning regulated categories (medical, finance, political), compliance officer approval required. Auto-detect via keywords (e.g. "medicine", "loan", "vote"). UI: "Compliance review required" badge. Compliance officer approves/rejects.

**Acceptance criteria:**
- Review queue loads in < 2 seconds for 500 pending promos.
- Trusted-tenant auto-approval completes in < 5 seconds.
- All review actions (approve, reject, suspend, reinstate) are audit-logged.
- Compliance review is mandatory for regulated categories.

### 3.9 Feature Flag Management

The feature flag admin page at `/admin/feature-flags` is the engineering dashboard for managing feature flags.

**Features:**

1. **List all feature flags** — `FeatureFlag` model (already exists at schema line 7687). Table: name, slug, description, enabled globally, enabled for % tenants, enabled for specific tenants count, enabled for plan tiers, enabled for verticals, last changed by, last changed at. Filters: enabled (true|false), last changed range. Search: name, slug, description.

2. **Per-flag detail** — `/admin/feature-flags/[slug]`:
   - **Name + description** — editable (engineering only). Audit log.
   - **Enabled globally** — toggle. Audit log.
   - **Per-tenant overrides** — `FeatureFlagOverride` (new model). Per override: tenant, enabled (true|false), reason, createdBy, createdAt. Actions: create override, edit override, delete override. Audit log.
   - **Per-plan-tier targeting** — enable for specific plan tiers (student/starter/growth/professional/business + ai_chatbot/ai_assistant/ai_employee/ai_workforce). Stored as JSON on `FeatureFlag` (new field `planTiersJson`).
   - **Per-vertical targeting** — enable for specific verticals (12 + other). Stored as JSON on `FeatureFlag` (new field `verticalsJson`).
   - **Rollout %** — gradual rollout (0% → 5% → 25% → 50% → 100%). Stored as `FeatureFlag.rolloutPercent`. Tenants assigned to the rollout bucket via hash(tenantId) % 100 < rolloutPercent.
   - **Kill switch** — instant off (sets `enabled=false` + `rolloutPercent=0`). Confirmation modal. Audit log.
   - **A/B test** — 50/50 split. Stored as `FeatureFlag.abTest=true`. Tenants assigned to control/variant via hash(tenantId) % 2.
   - **Analytics** — how many tenants see the flag, how many use the gated feature, impact on conversion/retention (read from `AnalyticsEvent`).

3. **Flag actions:**
   - **Create** — modal: name, slug, description, enabled, rolloutPercent, planTiers, verticals. Audit log.
   - **Edit** — edit any field. Audit log.
   - **Enable/disable globally** — toggle. Audit log.
   - **Enable/disable per tenant** — `FeatureFlagOverride`. Audit log.
   - **Enable/disable per plan tier** — edit `planTiersJson`. Audit log.
   - **Enable/disable per vertical** — edit `verticalsJson`. Audit log.
   - **Delete** — with usage check (warns if any tenant has the flag enabled). Confirmation modal. Audit log.

4. **Flag rollout patterns:**
   - **Gradual rollout** — 0% → 5% → 25% → 50% → 100% over days/weeks. UI: slider + "Apply" button. Auto-schedule via `ScheduledReport`-like cron.
   - **A/B test** — 50/50 split. UI: "Start A/B" button. Auto-track conversion in `AnalyticsEvent`.
   - **Kill switch** — instant off. UI: big red "Kill switch" button. Confirmation modal.

5. **Flag analytics** — `/admin/feature-flags/[slug]/analytics` — tenants with flag on vs off, feature usage by flag state, conversion/retention impact. Chart: line chart over time. Export CSV.

6. **Flag audit log** — `/admin/feature-flags/[slug]/audit` — list of all changes to this flag. Per change: adminUser, field changed, old value, new value, reason, timestamp.

**Acceptance criteria:**
- Flag list loads in < 2 seconds for 100 flags.
- Flag detail loads in < 2 seconds.
- All flag changes are audit-logged with old + new values.
- Gradual rollout auto-schedules via cron.
- Kill switch is instant (< 5 seconds).

### 3.10 Audit Log + Security

The audit log admin page at `/admin/audit-log` is the compliance officer + super_admin + engineering dashboard for audit trail + security.

**Features:**

1. **List all admin actions** — `AdminAuditLog` (new model). Table: adminUser, actionType, targetType (tenant|user|subscription|flag|integration|support_ticket|refund|credit|impersonation|data_export|data_deletion), targetId, reason, IP, userAgent, createdAt. Filters: adminUser, actionType, targetType, targetId, date range, IP. Search: reason. Pagination: 100/page. Export CSV.

2. **Audit log export** — CSV for compliance. Filter by date range + actionType. Generated async (large exports) + emailed to requester. Retention: 7 years for financial actions (refund, credit, waive), 3 years for general actions.

3. **Security incident log** — `/admin/audit-log/security` — failed login attempts (per admin email + per IP), suspicious IP (multiple failed logins from same IP), rate-limit hits (admin API > 100 req/min), PII access log (which admin viewed which tenant's PII fields, when). Filter by date range. Export CSV.

4. **Impersonation session log** — `/admin/audit-log/impersonation` — list of all `ImpersonationSession` rows. Per session: adminUser, tenant, reason, startedAt, endedAt, duration, write-mode (true|false), actions taken (count + list of `AdminAuditLog` rows with `actionType="impersonated_action"` + `metadata.impersonationSessionId`).

5. **PII access log** — `/admin/audit-log/pii` — list of admin actions that viewed tenant PII (phone, email, parentPhone, GSTIN, PAN). Per entry: adminUser, tenant, fields accessed, timestamp, reason. Filter by adminUser, tenant, date range.

6. **Session management** — `/admin/audit-log/sessions` — list of all active admin sessions. Per session: adminUser, IP, userAgent, startedAt, lastActivityAt. Actions: revoke any session (sets `AdminUser.tokensInvalidAt=now` for that admin). Audit log.

7. **API key management** — `/admin/audit-log/api-keys` — list of admin API keys (`AdminApiKey` model). Per key: adminUser, name, keyHash (masked), scopes (JSON), lastUsedAt, expiresAt, isActive. Actions: create (with scopes + expiry), revoke. Audit log.

**Acceptance criteria:**
- Audit log list loads in < 3 seconds for 10 000 rows (paginated + indexed).
- All admin actions are logged (no exceptions — `writeAdminAuditLog` called in every route handler).
- Export is async for large datasets (> 10K rows).
- Retention policy enforced (auto-delete after 7 years financial, 3 years general).
- PII access is logged separately for compliance.

### 3.11 Impersonation (Login as Tenant)

Impersonation is a RBAC-gated feature for super_admin + support_agent + onboarding_specialist.

**Features:**

1. **Start impersonation** — modal on tenant detail page (`/admin/tenants/[id]`): reason (required, min 20 chars), duration (15/30/60 min), write-mode (checkbox — super_admin approval required if true). Creates `ImpersonationSession` row + generates time-limited JWT with `impersonatedBy: adminUserId` + `tenantId` + `expiresAt` + `impersonationReason` + `writeMode`. Audit log.

2. **Impersonation JWT** — separate from admin JWT. Payload: `{ tenantId, userId: <tenant owner's userId>, role: "owner", impersonatedBy: <adminUserId>, impersonationReason, writeMode, exp }`. Signed with the same `SECRET` as admin JWT. Expires at `expiresAt` (max 60 min from start).

3. **Read-only by default** — `writeMode=false` means the impersonating admin can view all tenant pages but all action buttons (Save, Delete, Send) are disabled. UI: red banner "Impersonating {tenant name} — read-only" with a countdown timer + "End impersonation" button.

4. **Write mode** — `writeMode=true` enables action buttons. Requires super_admin approval (modal: reason, super_admin email). Super_admin approves via `/admin/approvals`. Audit log.

5. **All actions during impersonation are logged** — every API call from the impersonation session includes `impersonatedBy` + `impersonationSessionId` in the `AdminAuditLog` entry with `actionType="impersonated_action"`.

6. **Tenant notification** — after impersonation ends, auto-email the tenant's owner: "MindStack support agent Priya accessed your account on 2026-10-12 from 14:00 to 14:45 IST. Reason: Debug WhatsApp connection issue. If you did not expect this, please contact us at support@mindstack.ai."

7. **End impersonation** — "End impersonation" button (always visible during impersonation). Sets `ImpersonationSession.isActive=false` + `terminatedAt=now`. Redirects back to admin tenant detail page. Audit log.

8. **Active impersonations list** — `/admin/audit-log/impersonation` (see §3.10). Super_admin can end any active impersonation.

**Acceptance criteria:**
- Impersonation JWT max 60 min expiry.
- Read-only by default; write mode requires super_admin approval.
- All actions audit-logged with `impersonatedBy` + `impersonationSessionId`.
- Tenant emailed after session ends (with reason + duration + admin name).
- Super_admin can end any active impersonation.

### 3.12 Analytics + Monitoring

The analytics admin pages at `/admin/analytics/*` are role-aware dashboards for platform-wide + per-vertical + per-plan + funnel + retention + AI cost + error monitoring.

**Features:**

1. **Platform-wide analytics dashboard** — `/admin/analytics` — MRR, ARR, active tenants, query volume, AI cost, error rate. Time range filter (24h/7d/30d/90d/custom). Charts: line chart by day. Export CSV. (Same data as super admin dashboard §3.1 but with deeper drill-downs.)

2. **Per-vertical analytics** — `/admin/analytics/per-vertical` — for each of 12 verticals: query volume, MRR, churn, AI cost, tenant count. Bar chart + table. Click a vertical → tenant list filtered by that vertical.

3. **Per-plan-tier analytics** — `/admin/analytics/per-plan` — for each of 9 plans (5 base + 4 AI): tenant count, MRR, conversion rate, churn rate. Pie chart + table. Click a plan → tenant list filtered by that plan.

4. **Funnel analytics** — `/admin/analytics/funnel` — signup → profile complete → first chatbot → first WhatsApp → first AI Employee → first paid promotion. Per step: count, conversion %, avg time. Sankey diagram. Filter by date range + vertical.

5. **Retention cohorts** — `/admin/analytics/retention` — D1/D7/D30 retention by signup month. Heatmap. Filter by vertical + plan.

6. **AI cost analytics** — `/admin/analytics/ai-cost` — LLM tokens, WhatsApp messages, Razorpay transactions. Per tenant (top 50), per AI Employee role (R1-R7), per Copilot tool (top 50). Stacked bar chart by day. Export CSV.

7. **Error monitoring** — `/admin/analytics/errors` — 5xx rate, 4xx rate, top error endpoints, error trends. Line chart by day. Per endpoint: error count, error rate, last error message. Filter by date range + endpoint.

8. **Integration health** — `/admin/analytics/integrations` — 11 integrations (Razorpay, WhatsApp, Instagram, Firebase, Google Maps, Porter, ONDC, IRP, ABHA, POS, generic Webhook). Per integration: status (up/degraded/down), uptime 24h/7d/30d, last check, last incident, error count. List of last 100 incidents. Click an incident → incident detail (`/admin/incidents/[id]`).

9. **Real-time active users** — `/admin/analytics/realtime` — concurrent tenants (query volume last 5 min) + concurrent admin team members (admin sessions active). Refresh every 30 seconds.

10. **Custom report builder** — `/admin/analytics/custom` — admin defines metrics (MRR, query volume, etc.) + dimensions (vertical, plan, tenant) + filters + time range → preview table + export CSV/JSON. Save as `ScheduledReport` for recurring delivery.

**Acceptance criteria:**
- All analytics pages load in < 3 seconds (pre-aggregated in `TenantHealthMetric` + `AnalyticsEvent`).
- Real-time page refreshes every 30 seconds.
- Custom report builder produces CSV/JSON in < 10 seconds for 1 000 rows.
- All analytics are RBAC-aware (billing_agent sees billing-only; onboarding_specialist sees onboarding-only).

### 3.13 Integration Management

The integration admin page at `/admin/integrations` is the engineering dashboard for managing third-party integrations.

**Features:**

1. **List all integrations** — 11 integrations: Razorpay, WhatsApp Business API, Instagram Graph API, Firebase (Auth + FCM), Google Maps, Porter, ONDC, IRP (e-invoice), ABHA (Ayushman Bharat), POS connectors (Tally/Vyapar/Petpooja/Marg/Smartpriya), generic Webhook. Per integration: name, status (active/degraded/down), last check, last incident, uptime 24h/7d/30d, env vars configured (true|false), webhook URL, tenants connected count.

2. **Per-integration detail** — `/admin/integrations/[name]`:
   - **Status** — active/degraded/down (manually set by engineering or auto-detected via health check cron).
   - **Webhook URL** — display + copy button. For integrations with webhooks (Razorpay, WhatsApp, Instagram, Firebase, generic).
   - **API key** — encrypted in env vars. Masked display (`sk_live_***123`). Rotate button (engineering only — generates new key, updates env var, tests, retires old key after 7 days).
   - **Secret** — encrypted in env vars. Masked display. Rotate button.
   - **Per-tenant status** — which tenants have this integration connected. Per tenant: connected at, last sync, error count, config details (masked). For Razorpay: `TenantPaymentConfig` model. For WhatsApp/Instagram: `Channel` model. For POS: `PosConnection` model.
   - **Webhook delivery log** — last 100 webhooks. Per webhook: receivedAt, event type, payload (JSON), status (200/4xx/5xx), response time, retry count. Filter by status.
   - **Test webhook** — button to send a test event. Returns 200 expected. Engineering only.
   - **Disable integration** — toggle (super_admin only). Warns affected tenants count. Confirmation modal. Audit log. All API routes for this integration return 503 for all tenants.

3. **Integration actions:**
   - **Update webhook URL** — for integrations with configurable webhook URL. Engineering only. Audit log.
   - **Rotate API key** — engineering only. Generates new key, updates env var, tests, retires old key after 7 days. Audit log.
   - **Test webhook** — engineering only. Sends test event, verifies delivery, checks delivery log. Audit log.
   - **Disable integration** — super_admin only. Warns affected tenants. Audit log.

4. **POS connector management** — `/admin/integrations/pos` — per POS (Tally/Vyapar/Petpooja/Marg/Smartpriya): tenants connected, last sync, error count, sync frequency. Per tenant: `PosConnection` config (masked), last sync, error count. Actions: trigger sync now, disable sync. Audit log.

**Acceptance criteria:**
- Integration list loads in < 2 seconds.
- Integration detail loads in < 2 seconds.
- Webhook delivery log loads in < 3 seconds for 100 webhooks.
- Key rotation completes in < 30 seconds + retires old key after 7 days.
- All actions are audit-logged.

### 3.14 Onboarding Management

The onboarding admin page at `/admin/onboarding` is the onboarding_specialist dashboard.

**Features:**

1. **List all tenants in onboarding** — `profileComplete=false`. Table: tenant name, businessType, signupDate, last activity, completion % (Step 1-5), assigned specialist, last reminder sent. Filters: businessType, completion %, signupDate range, assigned specialist. Search: tenant name, email. Pagination: 50/page.

2. **Per-tenant onboarding detail** — `/admin/onboarding/[tenantId]`:
   - **5-step checklist** — Step 1: name (business name + businessType) — done/pending + last activity. Step 2: upload (first document uploaded) — done/pending + last activity + document count. Step 3: WhatsApp (WhatsApp channel connected) — done/pending + last activity + channel status. Step 4: widget (chatbot widget installed on website) — done/pending + last activity + widget URL. Step 5: test (first test query sent) — done/pending + last activity + query count.
   - **Assigned specialist** — adminUser with role `onboarding_specialist`. Change assignment.
   - **Last activity** — last login, last API call, last document upload, last WhatsApp message.
   - **Actions:**
     - **Send reminder email** — template: "Complete your MindStack AI setup" with link to dashboard. Audit log.
     - **Send reminder WhatsApp** — template: "Hi {name}, you're 60% done with MindStack AI setup. Need help? Reply to this message." (requires WhatsApp template approval). Audit log.
     - **Call tenant** — modal: outcome (reached/voicemail/no-answer), notes. Logs call to `OnboardingChecklist.lastCallAt` + `lastCallNotes`. Audit log.
     - **Complete step on behalf** (with consent) — for Step 4 (widget) — install widget on tenant's website (requires tenant's website URL + admin credentials). Modal: confirmation + consent checkbox. Audit log.
     - **Assign specialist** — change assigned specialist. Audit log.
     - **Mark as "needs help"** — flags tenant for super_admin review. Audit log.

3. **Onboarding funnel analytics** — `/admin/onboarding/analytics` — conversion rate per step, avg time per step, drop-off points. Funnel chart. Filter by date range + vertical. Export CSV.

4. **Onboarding checklist template** — `/admin/onboarding/template` — editable (super_admin only). Per step: name, description, completion criteria. Add/remove/reorder steps. Audit log.

5. **Onboarding automation** — `/admin/onboarding/automation` — auto-send reminder 24h after signup (if Step 2 not done), 7 days after signup (if Step 3 not done), 14 days after signup (if Step 5 not done). Toggle each automation on/off. Edit templates. Audit log.

**Acceptance criteria:**
- List loads in < 2 seconds for 500 onboarding tenants.
- All actions are audit-logged.
- Reminder emails/WhatsApp are queued (not sent synchronously).
- Onboarding automation runs via cron (daily at 10 AM IST).

### 3.15 Compliance + DPDP/Privacy

The compliance admin page at `/admin/compliance` is the compliance_officer dashboard.

**Features:**

1. **Data Subject Access Requests (DSAR) list** — `CustomerDataRequest` model (already exists). Table: tenant, type (export/deletion/correction), status (pending/processing/ready/expired), requestedAt, dueBy (DPDP: 30 days from requestedAt). Filters: status, type, dueBy range. Pagination: 50/page.

2. **Per-request detail** — `/admin/compliance/dsar/[id]`:
   - **Tenant** — name, businessType, contact email.
   - **Request type** — export / deletion / correction.
   - **Status** — pending → processing → ready (export) / in_grace → executed (deletion) / resolved (correction).
   - **Due by** — 30 days from requestedAt (DPDP mandate). SLA timer (green > 7 days, amber 3-7 days, red < 3 days or breached).
   - **Actions:**
     - **Process export** — gather all tenant data (User, Tenant, Chatbot, Documents, Conversations, AI Action Logs, Billing, etc. — list of ~50 models) → zip → upload to S3-compatible storage → generate secure download link (7-day expiry). Update status to "ready". Email link to tenant. Audit log.
     - **Process deletion** — soft delete (mark `Tenant.status="pending_deletion"`) → 30-day grace period (tenant can cancel) → hard delete (cascade across all models with `tenantId`). Update status to "in_grace" then "executed". Email to tenant at start + end of grace. Audit log.
     - **Process correction** — manually correct the requested data (e.g. update tenant name). Email confirmation to tenant. Audit log.
     - **Cancel** — if tenant cancels within grace period. Status to "cancelled". Audit log.

3. **Data export flow** — `/admin/compliance/export` — gather all tenant data:
   - User, Tenant, Chatbot, KnowledgeDocument, DocumentChunk, Conversation, Message, AiActionProposal, AiActionLog, UniversalInvoice, UniversalPayment, Subscription, TeamInvite, Channel, Notification, AnalyticsEvent, + 50+ vertical-specific models (Salon*, Coach*, Med*, Rest*, Kirana*, etc.) — all scoped by `tenantId`.
   - Zip the data (JSON per model) + upload to S3-compatible storage.
   - Generate secure download link (signed URL, 7-day expiry).
   - Email link to tenant's owner + compliance officer.

4. **Data deletion flow** — `/admin/compliance/deletion`:
   - Soft delete — `Tenant.status="pending_deletion"` + `DataDeletionRequest.graceEndsAt = now + 30 days`.
   - 30-day grace — tenant can cancel by logging in + clicking "Cancel deletion". Email reminders at 7 days, 3 days, 1 day before grace ends.
   - Hard delete — cascade delete across all 411 models scoped by `tenantId`. Generate deletion certificate (PDF). Email to tenant's owner + compliance officer. Audit log.

5. **GST compliance** — `/admin/compliance/gst`:
   - GSTR-1 (monthly — outward supplies) — auto-generated from `UniversalInvoice` where `tenantId = MindStack's own tenant` (B2B) + `kind = "invoice"`. Due 11th of next month.
   - GSTR-3B (monthly — summary return) — auto-generated from GSTR-1 + input tax credit. Due 20th of next month.
   - GSTR-9 (annual — annual return) — auto-generated from 12 months of GSTR-3B. Due 31st December of next FY.
   - E-invoice for B2B (>₹5 cr turnover or notified sectors) — auto-generate via IRP. Per invoice: IRN, QR code, PDF.
   - TDS certificates — quarterly (Form 16A for vendors, Form 16 for employees).
   - Export CSV + JSON for filing on GST portal.

6. **CERT-In compliance** — `/admin/compliance/cert-in`:
   - **Incident register** — list of cyber incidents (data breach, ransomware, DDoS, unauthorised access, phishing, identity theft, etc.). Per incident: title, severity, status, affectedTenants, reportedAt (must be ≤ 6 hours from awareness), reportFormat (Annexure I).
   - **6-hour timer** — countdown from incident creation. Red alert if > 6 hours.
   - **Quarterly report** — Annexure II. Auto-generated from incident register.
   - **Annual report** — Annexure III. Auto-generated from 4 quarterly reports.
   - **ICT log retention** — verify all ICT logs retained for 180 days in India (NTP sync with NPL/NIC).

7. **RBI compliance** — `/admin/compliance/rbi`:
   - **Refund TAT** — list of refunds with TAT (must be ≤ 7 working days). Filter by breached.
   - **Chargeback handling** — list of chargebacks from Razorpay. Per chargeback: tenant, amount, reason, status, response due.
   - **E-mandate register** — list of UPI AutoPay mandates. Per mandate: tenant, amount, frequency, next debit, pre-debit notification sent (24 hours before).
   - **Tokenization** — verify all card-on-file are tokenized (no raw card storage).

8. **TRAI compliance** — `/admin/compliance/trai`:
   - **DLT template registration** — list of WhatsApp/SMS templates with DLT registration status. Filter by unregistered.
   - **NDNC scrubbing** — verify all promotional SMS scrubbed against NDNC (1909).
   - **Time window** — verify all promotional messages sent between 10 AM - 9 PM IST.
   - **Quarterly compliance report** — auto-generated.

9. **Audit log retention policy** — `/admin/compliance/retention` — configure retention periods: 7 years for financial actions (refund, credit, waive), 3 years for general actions, 1 year for security incidents. Auto-delete via cron. Audit log.

10. **Data residency** — `/admin/compliance/residency` — verify all data stored in India (AWS ap-south-1 or equivalent). Document the region. Auto-check via AWS API.

**Acceptance criteria:**
- DPDP DSAR TAT ≤ 30 days (0 breaches).
- DPDP data breach notification TAT ≤ 72 hours.
- CERT-In incident reporting TAT ≤ 6 hours.
- GST return filing on time = 100%.
- RBI refund TAT ≤ 7 days = 100%.
- TRAI DLT template approval rate ≥ 95%.
- Audit log retention compliance = 100%.

### 3.16 Notifications + Alerts

The notifications admin pages at `/admin/notifications` + `/admin/alerts` are the admin's notification center + alert management.

**Features:**

1. **Admin notification center** — `/admin/notifications` — per admin: in-app notifications (list), email notifications (settings), Slack webhook (settings). Per notification: type, title, body, isRead, actionUrl, createdAt. Mark as read / mark all as read. Filter by type + date range.

2. **Alert rules** — `/admin/alerts/rules` — configurable alert rules:
   - Tenant suspended → notify super_admin + compliance_officer.
   - Large refund issued (> ₹10K) → notify super_admin + billing_agent.
   - Feature flag changed (global) → notify super_admin + engineering.
   - Integration down → notify engineering + super_admin.
   - Error rate > 5% → notify engineering.
   - AI cost > budget → notify super_admin + tenant's owner.
   - DPDP request received → notify compliance_officer.
   - Security incident → notify super_admin + compliance_officer + engineering.
   - Support ticket SLA breached → notify support_agent + super_admin.
   Per rule: name, condition (JSON), recipients (admin roles + Slack channel + email), enabled. Editable (super_admin only). Audit log.

3. **Notification preferences per admin user** — `/admin/notifications/preferences` — per admin: which alerts, which channels (in-app/email/Slack), per alert type. Editable.

4. **Escalation policy** — `/admin/alerts/escalation` — L1 → L2 → L3 auto-escalation if not acknowledged in X minutes. Per alert type: L1 (support_agent, 15 min), L2 (admin, 30 min), L3 (super_admin, 60 min). Editable (super_admin only). Audit log.

5. **On-call schedule** — `/admin/alerts/on-call` — engineering on-call rotation (weekly). Per week: primary on-call, secondary on-call. Calendar view. Editable (engineering lead). Slack integration (auto-message on-call on SEV1/SEV2).

6. **Incident management** — `/admin/incidents` (cross-link to §3.19) — create incident → acknowledge → resolve → post-mortem. 6-hour CERT-In timer for cyber incidents.

**Acceptance criteria:**
- Notifications delivered in < 5 seconds (in-app) + < 60 seconds (email) + < 10 seconds (Slack).
- Alert rules configurable + RBAC-gated.
- Escalation policy enforced via cron.
- On-call schedule integrated with Slack.

### 3.17 White-Label Admin Branding

The white-label admin page at `/admin/white-label` is the super_admin dashboard for managing reseller white-label.

**Features:**

1. **Reseller management** — `/admin/white-label/resellers` — list of resellers (`Reseller` model). Per reseller: name, logoUrl, primaryColor, customDomain (admin.<reseller>.com), revenueSharePercent, contactName, contactEmail, contactPhone, status (active|suspended), tenant count, MRR, revenue share amount. Filters: status, tenant count range, MRR range. Pagination: 50/page.

2. **Per-reseller detail** — `/admin/white-label/resellers/[id]`:
   - **Branding** — logoUrl, primaryColor, secondaryColor, accentColor, faviconUrl, customDomain, parentPortalSubdomain.
   - **Revenue share** — revenueSharePercent. Auto-calculated monthly: (sum of MRR of reseller's tenants) × revenueSharePercent. Payout schedule (monthly).
   - **Tenants** — list of `ResellerTenant` for this reseller. Per tenant: name, businessType, planTier, MRR, signupDate.
   - **Actions:** create reseller, edit reseller, suspend reseller (sets `status="suspended"` — reseller's tenants stay active but reseller cannot onboard new tenants), reinstate.

3. **Per-reseller branding applied to:**
   - Admin portal itself — when accessed via `admin.<reseller-domain>.com`, the portal shows reseller's logo + colors instead of MindStack branding.
   - Email from name + address — `fromName = reseller.appName`, `fromAddress = noreply@<reseller-domain>.com`.
   - WhatsApp business display name — reseller's appName.
   - Parent portal subdomain — `parents.<reseller-domain>.com`.

4. **Reseller revenue share** — `/admin/white-label/revenue` — monthly payout calculation. Per reseller: gross MRR, revenue share %, payout amount, payout status (pending|processed). Auto-generate payout invoice on the 1st of each month. Process payout via Razorpay X. Audit log.

**Acceptance criteria:**
- Reseller branding applied to admin portal + emails + WhatsApp + parent portal.
- Revenue share auto-calculated monthly + payout processed via Razorpay X.
- All reseller actions audit-logged.

### 3.18 Owner-Commands + Bulk Operations

The bulk operations admin page at `/admin/bulk` is the super_admin dashboard for bulk tenant + AI Employee + billing + data operations.

**Features:**

1. **Bulk tenant actions:**
   - Bulk suspend — select tenants (via filter) → modal: reason, confirmation. Suspends all selected tenants. Progress bar. Cancel button. Audit log.
   - Bulk plan change — select tenants → modal: new plan, prorate (yes/no), confirmation. Changes plan for all selected. Progress. Cancel. Audit log.
   - Bulk feature flag enable — select tenants → modal: flag slug, enable/disable, reason, confirmation. Creates `FeatureFlagOverride` for each. Progress. Cancel. Audit log.
   - Bulk email — select tenants → modal: subject, body (markdown), sender (MindStack <noreply@mindstack.ai>), confirmation. Queues emails (via Mailgun/SendGrid). Progress. Cancel. Audit log.

2. **Bulk AI Employee actions:**
   - Bulk enable R7 for all tenants on professional+ plan — modal: confirmation. Enables R7 for all matching tenants. Progress. Cancel. Audit log.
   - Bulk update commandTemplate for all tenants — modal: role, new template, confirmation. Updates `AiEmployeeRoleConfig.commandTemplate`. Progress. Cancel. Audit log.

3. **Bulk billing:**
   - Bulk issue credit — select tenants → modal: amount, reason, expiry, confirmation. Creates `BillingAdjustment` for each. Progress. Cancel. Audit log.
   - Bulk extend trial — select tenants → modal: extension days, reason, confirmation. Updates `Subscription.trialEndsAt`. Progress. Cancel. Audit log.

4. **Bulk data operations:**
   - Bulk export tenant list — modal: filters, format (CSV/JSON), fields. Generates file. Download link.
   - Bulk export MRR report — modal: time range, breakdown (by vertical/plan/tenant). Generates CSV.
   - Bulk export audit log — modal: date range, actionType, targetType. Generates CSV.

5. **All bulk operations require super_admin approval** — `BulkOperation` model (new) with status: pending → approved → running → completed/failed/cancelled. Super_admin approves via `/admin/approvals`. Progress tracked in real-time (WebSocket). Cancel mid-operation. Audit log.

6. **Dry-run mode** — for all bulk operations, a dry-run option: "Show me the first 10 affected tenants without making changes." Confirmation modal shows the dry-run results before the actual run.

**Acceptance criteria:**
- All bulk operations require super_admin approval.
- Dry-run mode shows first 10 affected.
- Progress tracked in real-time (WebSocket).
- Cancel mid-operation (rolls back uncommitted changes).
- All bulk operations audit-logged.

### 3.19 Knowledge Base (Internal)

The internal KB admin page at `/admin/kb` is the admin team's internal knowledge base (separate from tenant KB).

**Features:**

1. **Articles** — `/admin/kb` — list of `KnowledgeArticle` rows. Per article: title, category, tags, slug, version, lastEditedBy, lastEditedAt. Filters: category, tags, lastEdited range. Search: title, body. Pagination: 50/page.

2. **Per-article detail** — `/admin/kb/[slug]`:
   - **Body** — markdown. Editable (all admin roles with KB access). Live preview.
   - **Category** — onboarding_playbooks, common_support_answers, integration_setup_guides, billing_policies, compliance_procedures, incident_response_runbooks, engineering_docs, product_specs.
   - **Tags** — free-form tags for search.
   - **Version history** — every edit creates a new version. Diff view between versions. Restore old version.
   - **Edit history** — who edited when. Audit log.

3. **Search + categories + tags** — full-text search across article body (BM25 or simple `ILIKE`). Category filter. Tag filter. Sort by relevance, last edited, popularity (views count).

4. **Link articles to support tickets** — "Insert canned response" dropdown in ticket reply box. Auto-suggest KB articles based on ticket subject/body (BM25).

**Acceptance criteria:**
- KB search loads in < 1 second for 500 articles.
- All edits are versioned + audit-logged.
- Canned response insertion works from ticket reply box.

### 3.20 Reports + Exports

The reports admin page at `/admin/reports` is the admin dashboard for scheduled + on-demand reports.

**Features:**

1. **Scheduled reports** — `/admin/reports/scheduled` — list of `ScheduledReport` rows. Per report: name, schedule (cron), recipients (emails + Slack channels), format (CSV/JSON/PDF), last run, next run, isActive. Filters: isActive, schedule. Pagination: 50/page.

2. **Per-report detail** — `/admin/reports/scheduled/[id]`:
   - **Name + description** — editable.
   - **Schedule** — cron expression (e.g. `0 9 * * 1` for every Monday 9 AM). Editable. Next 5 runs preview.
   - **Recipients** — email addresses + Slack channels. Editable.
   - **Format** — CSV/JSON/PDF. Editable.
   - **Query** — pre-defined report types: MRR, churn, AI cost, support SLA, error rate, onboarding funnel, retention cohorts, GST, DPDP, CERT-In. Editable (super_admin only).
   - **Last 10 runs** — per run: startedAt, completedAt, status (success|failed), file URL (S3), recipients delivered.
   - **Actions:** run now (manual), pause, resume, edit, delete. Audit log.

3. **On-demand reports** — `/admin/reports/on-demand`:
   - Select report type (MRR, churn, AI cost, support SLA, error rate, onboarding funnel, retention cohorts, GST, DPDP, CERT-In).
   - Configure filters (date range, vertical, plan, tenant).
   - Generate (async — large reports emailed).
   - Download.

4. **Custom report builder** — `/admin/reports/custom` (cross-link to §3.12 feature 10).

5. **Report delivery** — email (via Mailgun/SendGrid) + Slack (via webhook) + Google Sheets (via Google Sheets API — auto-create a new sheet with the report data).

6. **Regulatory reports:**
   - GST return (GSTR-1/3B/9) — monthly/quarterly/annual.
   - TDS return (Form 26Q, 27Q) — quarterly.
   - DPDP annual report — annual.
   - CERT-In quarterly + annual report (Annexure II/III).
   - RBI payment aggregator report — monthly.
   - TRAI DLT compliance report — quarterly.

**Acceptance criteria:**
- Scheduled reports run on time (cron accuracy).
- On-demand reports < 10 seconds for 1 000 rows.
- Custom report builder < 30 seconds for 10 000 rows.
- All regulatory reports auto-generated.

---

## 4. Technical Architecture

### 4.1 New Prisma models (~25 new `Admin*` models)

```prisma
// ─── Admin Panel — Internal team (separate from tenant User) ─────────────

model AdminUser {
  id              String    @id @default(cuid())
  email           String    @unique
  hashedPassword  String
  name            String
  role            String    @default("admin") // super_admin|admin|support_agent|billing_agent|onboarding_specialist|compliance_officer|engineering
  scope           String?   // JSON: { allowedSections: string[], allowedVerticals: string[], maskedPII: boolean }
  isActive        Boolean   @default(true)
  lastLogin       DateTime?
  tokensInvalidAt DateTime? // instant session revocation
  twoFactorSecret String?   // TOTP secret (encrypted)
  twoFactorEnabled Boolean  @default(false)
  preferredLocale String    @default("en") // en|hi
  invitedBy       String?   // AdminUser.id
  invitedAt       DateTime?
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt

  auditLogs       AdminAuditLog[]
  supportTickets  SupportTicket[] @relation("AssignedTo")
  impersonations  ImpersonationSession[] @relation("AdminUser")
  apiKeys         AdminApiKey[]
  notifications   AdminNotification[]
  bulkOps         BulkOperation[]
  kbArticles      KnowledgeArticle[] @relation("LastEditedBy")
  cannedResponses CannedResponse[]

  @@index([role, isActive])
  @@index([lastLogin])
}

model AdminRole {
  id              String   @id @default(cuid())
  name            String   @unique // super_admin|admin|support_agent|billing_agent|onboarding_specialist|compliance_officer|engineering
  description     String?
  permissions     String   // JSON: { section: "read"|"write"|"none" }
  isDefault       Boolean  @default(false)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  @@index([name])
}

model AdminPermission {
  id              String   @id @default(cuid())
  slug            String   @unique // e.g. "tenant.suspend", "refund.issue", "flag.change", "impersonate", "data.export"
  name            String
  description     String?
  category        String   // tenant|billing|support|flag|integration|compliance|team|ai_employee|copilot|asset|analytics|impersonation|data
  createdAt       DateTime @default(now())
  @@index([category])
}

model AdminAuditLog {
  id              String   @id @default(cuid())
  adminUserId     String
  actionType      String   // tenant_suspend|tenant_reactivate|tenant_cancel|tenant_delete|refund_issue|credit_issue|plan_change|trial_extend|flag_change|flag_override|impersonate|impersonated_action|data_export|data_deletion|integration_rotate|integration_disable|bulk_op|ticket_assign|ticket_resolve|ticket_escalate|team_invite|team_role_change|team_deactivate|session_revoke|pii_access|kb_edit|canned_response_edit|report_run|alert_acknowledge|incident_resolve
  targetType      String   // tenant|user|subscription|flag|integration|support_ticket|refund|credit|impersonation|data_export|data_deletion|bulk_op|team|session|api_key|pii|kb|canned_response|report|alert|incident
  targetId        String?
  reason          String?
  metadata        String?  // JSON: action-specific data
  ip              String?
  userAgent       String?
  createdAt       DateTime @default(now())
  adminUser       AdminUser @relation(fields: [adminUserId], references: [id], onDelete: Cascade)
  @@index([adminUserId, createdAt])
  @@index([actionType, createdAt])
  @@index([targetType, targetId])
}

model SupportTicket {
  id              String   @id @default(cuid())
  tenantId        String
  subject         String
  body            String
  category        String   // billing|technical|onboarding|feature_request|complaint|other
  priority        String   @default("medium") // low|medium|high|urgent
  status          String   @default("new") // new|open|pending|resolved|closed
  assignedToId    String?  // AdminUser.id
  slaResponseBy   DateTime
  slaResolveBy    DateTime
  firstResponseAt DateTime?
  resolvedAt      DateTime?
  csatScore       Int?     // 1-5
  source          String   @default("in_app") // in_app|email|whatsapp|phone
  tagsJson        String?  // JSON: [tag]
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  assignedTo      AdminUser? @relation("AssignedTo", fields: [assignedToId], references: [id], onDelete: SetNull)
  messages        SupportTicketMessage[]
  @@index([tenantId, status])
  @@index([assignedToId, status])
  @@index([priority, createdAt])
  @@index([slaResponseBy])
  @@index([slaResolveBy])
}

model SupportTicketMessage {
  id              String   @id @default(cuid())
  ticketId        String
  fromAdminId     String?  // AdminUser.id (null if from tenant)
  fromTenantUserId String? // User.id (null if from admin)
  body            String   // markdown
  attachmentsJson String?  // JSON: [fileUrl]
  isInternal      Boolean  @default(false) // private to admin team
  createdAt       DateTime @default(now())
  ticket          SupportTicket @relation(fields: [ticketId], references: [id], onDelete: Cascade)
  @@index([ticketId, createdAt])
}

model FeatureFlagOverride {
  id              String   @id @default(cuid())
  flagSlug        String   // FeatureFlag.slug
  tenantId        String
  enabled         Boolean
  reason          String?
  createdBy       String?  // AdminUser.id
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  @@unique([flagSlug, tenantId])
  @@index([tenantId])
}

model ImpersonationSession {
  id              String   @id @default(cuid())
  adminUserId     String
  tenantId        String
  reason          String   // min 20 chars
  jwt             String   // time-limited JWT
  expiresAt       DateTime // max 60 min from createdAt
  writeMode       Boolean  @default(false) // read-only by default
  isActive        Boolean  @default(true)
  terminatedAt    DateTime?
  terminatedBy    String?  // AdminUser.id
  createdAt       DateTime @default(now())
  adminUser       AdminUser @relation(fields: [adminUserId], references: [id], onDelete: Cascade)
  @@index([adminUserId, createdAt])
  @@index([tenantId, isActive])
  @@index([expiresAt])
}

model ComplianceReport {
  id              String   @id @default(cuid())
  type            String   // dpdp|gst|cert_in|tds|annual|rbi|trai
  period          String   // "2026-01" or "2026-Q1" or "2026"
  status          String   @default("draft") // draft|filed|archived
  fileUrl         String?  // S3 URL
  createdBy       String?  // AdminUser.id
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  @@index([type, period])
}

model BillingAdjustment {
  id              String   @id @default(cuid())
  tenantId        String
  type            String   // refund|credit|prorate|waiver
  amountPaise     Int
  reason          String
  status          String   @default("pending") // pending|approved|executed|rejected
  approvedBy      String?  // AdminUser.id
  approvedAt      DateTime?
  executedAt      DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  @@index([tenantId, status])
  @@index([type, createdAt])
}

model TenantHealthMetric {
  id              String   @id @default(cuid())
  tenantId        String
  snapshotAt      DateTime
  queryVolume24h  Int      @default(0)
  errorRate24h    Float    @default(0)
  aiCost24hInr    Float    @default(0)
  lastLogin       DateTime?
  integrationStatus String? // JSON: { razorpay: "active", whatsapp: "active", ... }
  onboardingCompletion Float @default(0) // 0-100
  createdAt       DateTime @default(now())
  @@index([tenantId, snapshotAt])
}

model SystemAlert {
  id              String   @id @default(cuid())
  alertType       String   // integration_down|error_spike|ai_cost_overrun|dpdp_request|security_incident|sla_breach
  severity        String   @default("warning") // info|warning|critical
  title           String
  body            String?
  status          String   @default("active") // active|acknowledged|resolved
  acknowledgedBy  String?  // AdminUser.id
  acknowledgedAt  DateTime?
  resolvedAt      DateTime?
  metadata        String?  // JSON
  createdAt       DateTime @default(now())
  @@index([status, severity, createdAt])
  @@index([alertType, createdAt])
}

model AdminNotification {
  id              String   @id @default(cuid())
  adminUserId     String
  type            String   // alert|approval|ticket|bulk_op|report|system
  title           String
  body            String?
  isRead          Boolean  @default(false)
  actionUrl       String?
  createdAt       DateTime @default(now())
  adminUser       AdminUser @relation(fields: [adminUserId], references: [id], onDelete: Cascade)
  @@index([adminUserId, isRead, createdAt])
}

model OnboardingChecklist {
  id              String   @id @default(cuid())
  tenantId        String   @unique
  step1Named      Boolean  @default(false)
  step2Uploaded   Boolean  @default(false)
  step3Whatsapp   Boolean  @default(false)
  step4Widget     Boolean  @default(false)
  step5Test       Boolean  @default(false)
  completedAt     DateTime?
  assignedSpecialistId String? // AdminUser.id
  lastActivityAt  DateTime?
  lastReminderSentAt DateTime?
  lastCallAt      DateTime?
  lastCallNotes   String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  @@index([assignedSpecialistId])
  @@index([lastActivityAt])
}

model DataExportRequest {
  id              String   @id @default(cuid())
  tenantId        String
  status          String   @default("pending") // pending|processing|ready|expired
  downloadUrl     String?
  expiresAt       DateTime?
  requestedBy     String?  // AdminUser.id
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  @@index([tenantId, status])
}

model DataDeletionRequest {
  id              String   @id @default(cuid())
  tenantId        String
  status          String   @default("pending") // pending|in_grace|executed|cancelled
  graceEndsAt     DateTime?
  executedAt      DateTime?
  requestedBy     String?  // AdminUser.id
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  @@index([tenantId, status])
}

model AdminApiKey {
  id              String   @id @default(cuid())
  adminUserId     String
  name            String
  keyHash         String
  scopes          String?  // JSON: [permission slug]
  lastUsedAt      DateTime?
  expiresAt       DateTime?
  isActive        Boolean  @default(true)
  createdAt       DateTime @default(now())
  adminUser       AdminUser @relation(fields: [adminUserId], references: [id], onDelete: Cascade)
  @@index([adminUserId, isActive])
}

model Reseller {
  id              String   @id @default(cuid())
  name            String
  logoUrl         String?
  primaryColor    String   @default("#145A32")
  secondaryColor  String   @default("#0F4226")
  accentColor     String   @default("#F59E0B")
  customDomain    String?
  revenueSharePercent Float @default(15)
  contactName     String?
  contactEmail    String?
  contactPhone    String?
  status          String   @default("active") // active|suspended
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  tenants         ResellerTenant[]
  @@index([status])
}

model ResellerTenant {
  id              String   @id @default(cuid())
  resellerId      String
  tenantId        String
  createdAt       DateTime @default(now())
  reseller        Reseller @relation(fields: [resellerId], references: [id], onDelete: Cascade)
  @@unique([resellerId, tenantId])
  @@index([tenantId])
}

model ScheduledReport {
  id              String   @id @default(cuid())
  name            String
  description     String?
  schedule        String   // cron expression
  recipients      String   // JSON: [email or slack channel]
  format          String   @default("csv") // csv|json|pdf
  reportType      String   // mrr|churn|ai_cost|support_sla|error_rate|onboarding_funnel|retention|gst|dpdp|cert_in|rbi|trai
  filters        String?  // JSON: filters config
  lastRunAt       DateTime?
  nextRunAt       DateTime?
  isActive        Boolean  @default(true)
  createdBy       String?  // AdminUser.id
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  @@index([isActive, nextRunAt])
}

model Incident {
  id              String   @id @default(cuid())
  title           String
  severity        String   // sev1|sev2|sev3
  status          String   @default("investigating") // investigating|identified|monitoring|resolved
  impact          String?  // JSON: { affectedTenants: [tenantId], affectedIntegrations: [name] }
  postMortemUrl   String?
  certInReported  Boolean  @default(false)
  certInReportedAt DateTime?
  createdAt       DateTime @default(now())
  resolvedAt      DateTime?
  @@index([status, severity])
  @@index([createdAt])
}

model IntegrationHealth {
  id              String   @id @default(cuid())
  integration     String   // razorpay|whatsapp|instagram|firebase|google_maps|porter|ondc|irp|abha|pos|webhook
  status          String   @default("up") // up|degraded|down
  lastCheckAt     DateTime?
  lastError       String?
  uptime24h       Float    @default(100)
  uptime7d        Float    @default(100)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  @@unique([integration])
}

model BulkOperation {
  id              String   @id @default(cuid())
  adminUserId     String
  operationType   String   // bulk_suspend|bulk_plan_change|bulk_flag_enable|bulk_email|bulk_credit|bulk_trial_extend
  targetCount     Int      @default(0)
  successCount    Int      @default(0)
  failureCount    Int      @default(0)
  status          String   @default("pending") // pending|approved|running|completed|failed|cancelled
  results         String?  // JSON: per-target result
  dryRun          Boolean  @default(false)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  adminUser       AdminUser @relation(fields: [adminUserId], references: [id], onDelete: Cascade)
  @@index([adminUserId, status])
  @@index([status, createdAt])
}

model KnowledgeArticle {
  id              String   @id @default(cuid())
  title           String
  body            String   // markdown
  category        String   // onboarding_playbooks|common_support_answers|integration_setup_guides|billing_policies|compliance_procedures|incident_response_runbooks|engineering_docs|product_specs
  tagsJson        String?  // JSON: [tag]
  slug            String   @unique
  version         Int      @default(1)
  lastEditedById  String?  // AdminUser.id
  lastEditedAt    DateTime @default(now())
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  lastEditedBy    AdminUser? @relation("LastEditedBy", fields: [lastEditedById], references: [id], onDelete: SetNull)
  @@index([category, updatedAt])
  @@index([slug])
}

model CannedResponse {
  id              String   @id @default(cuid())
  title           String
  body            String   // markdown with placeholders
  category        String
  createdById     String?  // AdminUser.id
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  createdBy       AdminUser? @relation(fields: [createdById], references: [id], onDelete: SetNull)
  @@index([category])
}
```

**Total: 25 new `Admin*` models.**

### 4.2 API routes — extend `/api/v1/admin/` with ~80 new routes

(Existing 17 routes are kept; new routes are added under the same `/api/v1/admin/` prefix.)

**Auth (5 routes):**
- `POST /api/v1/admin/auth/login` — email + password + 2FA. Returns admin JWT.
- `POST /api/v1/admin/auth/logout` — invalidate session.
- `GET /api/v1/admin/auth/me` — current admin user + role + scope.
- `POST /api/v1/admin/auth/refresh` — refresh JWT.
- `POST /api/v1/admin/auth/2fa/setup` — generate TOTP secret + QR code.

**Super admin dashboard (6 routes):**
- `GET /api/v1/admin/dashboard/overview` — MRR, ARR, churn, trial-to-paid, query volume, AI cost, error rate, integration status.
- `GET /api/v1/admin/dashboard/mrr` — MRR over time.
- `GET /api/v1/admin/dashboard/query-volume` — query volume by channel.
- `GET /api/v1/admin/dashboard/ai-cost` — AI cost breakdown.
- `GET /api/v1/admin/dashboard/error-rate` — error rate by route.
- `GET /api/v1/admin/dashboard/integrations` — integration status.

**Tenants (10 routes):**
- `GET /api/v1/admin/tenants` — list with filters.
- `GET /api/v1/admin/tenants/[id]` — detail.
- `POST /api/v1/admin/tenants/[id]/suspend` — suspend.
- `POST /api/v1/admin/tenants/[id]/reactivate` — reactivate.
- `POST /api/v1/admin/tenants/[id]/cancel` — cancel.
- `POST /api/v1/admin/tenants/[id]/impersonate` — start impersonation.
- `POST /api/v1/admin/impersonation/end` — end impersonation.
- `POST /api/v1/admin/tenants/[id]/delete` — DPDP-compliant delete.
- `GET /api/v1/admin/tenants/[id]/health` — health metrics.
- `GET /api/v1/admin/tenants/[id]/feature-flags` — per-tenant flag overrides.
- `POST /api/v1/admin/tenants/[id]/feature-flags` — create override.
- `PATCH /api/v1/admin/tenants/[id]/ai-budget` — update CopilotTenantBudget.

**Team (8 routes):**
- `GET /api/v1/admin/team` — list (existing, extend with admin roles).
- `POST /api/v1/admin/team` — invite (existing, extend for AdminUser).
- `PATCH /api/v1/admin/team/[id]` — edit role/scope.
- `POST /api/v1/admin/team/[id]/deactivate` — deactivate.
- `POST /api/v1/admin/team/[id]/revoke-sessions` — instant revocation (extends existing `/[id]/revoke`).
- `GET /api/v1/admin/team/roles` — list roles + permissions.
- `POST /api/v1/admin/team/roles` — create role.
- `PATCH /api/v1/admin/team/roles/[id]` — edit role.

**Support (8 routes):**
- `GET /api/v1/admin/support/tickets` — list with filters.
- `POST /api/v1/admin/support/tickets` — create (manual or auto from tenant Help).
- `GET /api/v1/admin/support/tickets/[id]` — detail.
- `POST /api/v1/admin/support/tickets/[id]/messages` — add message.
- `POST /api/v1/admin/support/tickets/[id]/assign` — assign.
- `POST /api/v1/admin/support/tickets/[id]/resolve` — resolve.
- `POST /api/v1/admin/support/tickets/[id]/escalate` — escalate to engineering.
- `GET /api/v1/admin/support/canned-responses` — list canned responses.
- `POST /api/v1/admin/support/canned-responses` — create.

**Billing (10 routes):**
- `GET /api/v1/admin/billing/subscriptions` — list (extends existing `/subscription`).
- `GET /api/v1/admin/billing/subscriptions/[id]` — detail.
- `POST /api/v1/admin/billing/subscriptions/[id]/change-plan` — change plan with prorate.
- `POST /api/v1/admin/billing/subscriptions/[id]/cancel` — cancel.
- `POST /api/v1/admin/billing/refunds` — create refund request.
- `POST /api/v1/admin/billing/refunds/[id]/approve` — approve (super_admin for > ₹10K).
- `POST /api/v1/admin/billing/credits` — create credit.
- `POST /api/v1/admin/billing/credits/[id]/approve` — approve.
- `POST /api/v1/admin/billing/reconciliation` — payout reconciliation.
- `POST /api/v1/admin/billing/gst-invoice` — generate GST e-invoice.

**AI Employees (6 routes):**
- `GET /api/v1/admin/ai-employees` — list all (cross-tenant).
- `GET /api/v1/admin/ai-employees/[roleId]/[tenantId]` — per-employee detail.
- `PATCH /api/v1/admin/ai-employees/[roleId]/[tenantId]/config` — edit config.
- `GET /api/v1/admin/ai-employees/roi` — ROI dashboard.
- `GET /api/v1/admin/ai-employees/ticks/live` — live tick monitor (WebSocket).
- `POST /api/v1/admin/ai-employees/versions/upgrade` — upgrade planner model.

**Copilot tools (7 routes):**
- `GET /api/v1/admin/copilot/tools` — list all 1 652 tools.
- `GET /api/v1/admin/copilot/tools/[slug]` — detail.
- `PATCH /api/v1/admin/copilot/tools/[slug]` — edit examples/description/destructive/requiresConfirmation.
- `POST /api/v1/admin/copilot/tools/[slug]/enable` — enable globally.
- `POST /api/v1/admin/copilot/tools/[slug]/disable` — disable globally.
- `GET /api/v1/admin/copilot/tools/[slug]/health` — tool health.
- `POST /api/v1/admin/copilot/tools/[slug]/override` — per-tenant override.

**ASSET (5 routes):**
- `GET /api/v1/admin/asset-promotions` — list (extends existing `/review-queue`).
- `POST /api/v1/admin/asset-promotions/[id]/approve` — approve (existing).
- `POST /api/v1/admin/asset-promotions/[id]/reject` — reject (existing).
- `POST /api/v1/admin/asset-promotions/[id]/compliance-approve` — compliance officer approval.
- `POST /api/v1/admin/asset-promotions/tenants/[tenantId]/trust` — set assetPromoTrusted.
- `POST /api/v1/admin/asset-promotions/tenants/[tenantId]/suspend` — set assetPromoSuspended.

**Feature flags (6 routes):**
- `GET /api/v1/admin/feature-flags` — list.
- `POST /api/v1/admin/feature-flags` — create.
- `GET /api/v1/admin/feature-flags/[slug]` — detail.
- `PATCH /api/v1/admin/feature-flags/[slug]` — edit.
- `POST /api/v1/admin/feature-flags/[slug]/rollout` — gradual rollout.
- `POST /api/v1/admin/feature-flags/[slug]/kill` — kill switch.

**Audit log (3 routes):**
- `GET /api/v1/admin/audit-log` — list with filters.
- `POST /api/v1/admin/audit-log/export` — export CSV.
- `GET /api/v1/admin/audit-log/pii` — PII access log.

**Analytics (6 routes):**
- `GET /api/v1/admin/analytics/per-vertical` — per-vertical.
- `GET /api/v1/admin/analytics/per-plan` — per-plan.
- `GET /api/v1/admin/analytics/funnel` — funnel.
- `GET /api/v1/admin/analytics/retention` — retention.
- `GET /api/v1/admin/analytics/ai-cost` — AI cost.
- `GET /api/v1/admin/analytics/errors` — error monitoring.

**Integrations (5 routes):**
- `GET /api/v1/admin/integrations` — list.
- `GET /api/v1/admin/integrations/[name]` — detail.
- `POST /api/v1/admin/integrations/[name]/rotate-key` — rotate API key.
- `POST /api/v1/admin/integrations/[name]/test-webhook` — test webhook.
- `POST /api/v1/admin/integrations/[name]/disable` — disable.

**Onboarding (4 routes):**
- `GET /api/v1/admin/onboarding/list` — list onboarding tenants.
- `GET /api/v1/admin/onboarding/[tenantId]` — detail.
- `POST /api/v1/admin/onboarding/[tenantId]/remind` — send reminder.
- `POST /api/v1/admin/onboarding/[tenantId]/complete-step` — complete on behalf.

**Compliance (8 routes):**
- `GET /api/v1/admin/compliance/dsar` — list DSARs (extends existing `/customer-data-requests`).
- `POST /api/v1/admin/compliance/dsar/[id]/process` — process.
- `POST /api/v1/admin/compliance/data-export` — export tenant data.
- `POST /api/v1/admin/compliance/data-deletion` — soft delete.
- `POST /api/v1/admin/compliance/data-deletion/[id]/execute` — hard delete.
- `GET /api/v1/admin/compliance/gst-returns` — GST returns.
- `POST /api/v1/admin/compliance/gst-returns/[period]/generate` — generate.
- `GET /api/v1/admin/compliance/cert-in` — CERT-In incidents.

**Notifications + alerts (4 routes):**
- `GET /api/v1/admin/notifications` — list per admin.
- `POST /api/v1/admin/notifications/[id]/read` — mark as read.
- `GET /api/v1/admin/alerts` — list alerts.
- `POST /api/v1/admin/alerts/[id]/acknowledge` — acknowledge.

**White-label (3 routes):**
- `GET /api/v1/admin/resellers` — list resellers.
- `POST /api/v1/admin/resellers` — create.
- `PATCH /api/v1/admin/resellers/[id]` — edit.

**Reports (3 routes):**
- `GET /api/v1/admin/reports/scheduled` — list.
- `POST /api/v1/admin/reports/scheduled` — create.
- `POST /api/v1/admin/reports/on-demand` — generate on-demand.

**Incidents (3 routes):**
- `GET /api/v1/admin/incidents` — list.
- `POST /api/v1/admin/incidents` — create.
- `POST /api/v1/admin/incidents/[id]/acknowledge` — acknowledge.

**Bulk operations (3 routes):**
- `POST /api/v1/admin/bulk/tenants-suspend` — bulk suspend.
- `POST /api/v1/admin/bulk/plan-change` — bulk plan change.
- `POST /api/v1/admin/bulk/email` — bulk email.

**Knowledge base (3 routes):**
- `GET /api/v1/admin/kb` — list articles.
- `POST /api/v1/admin/kb` — create article.
- `PATCH /api/v1/admin/kb/[slug]` — edit article.

**Total new routes: ~110** (slightly more than the original 80 estimate due to the depth of each section).

### 4.3 Lib files under `src/lib/admin/` (~20 files)

1. **`auth-service.ts`** (~250 LOC) — admin JWT (separate from tenant JWT), session, RBAC check helpers, 2FA verification, password policy enforcement, IP allowlist check.
2. **`rbac-service.ts`** (~200 LOC) — `canAccess(adminUser, "tenant.suspend")` permission check. Reads `AdminRole.permissions` + `AdminPermission` model.
3. **`audit-log-service.ts`** (~150 LOC) — `writeAdminAuditLog({ adminUserId, actionType, targetType, targetId, reason, metadata, ip, userAgent })`. Query + export helpers.
4. **`tenant-service.ts`** (~400 LOC) — listTenants, getTenant, suspendTenant, reactivateTenant, cancelTenant, deleteTenant, impersonateTenant, getTenantHealth.
5. **`team-service.ts`** (~300 LOC) — inviteTeamMember, acceptInvite, editTeamMember, deactivateTeamMember, revokeSessions, listTeamActivity.
6. **`support-ticket-service.ts`** (~400 LOC) — createTicket, assignTicket, resolveTicket, escalateTicket, slaCheck, autoAssign (round-robin), cannedResponse CRUD.
7. **`billing-service.ts`** (~400 LOC) — changePlan (with prorate), cancelSubscription, issueRefund (with approval), issueCredit, waiveInvoice, extendTrial, reconcilePayouts, generateGstInvoice.
8. **`ai-employee-admin-service.ts`** (~350 LOC) — listAllEmployees, getEmployeeRoi, updateConfig, toggleRoleGlobally, monitorTicks, learningLoopHealth.
9. **`copilot-tool-admin-service.ts`** (~350 LOC) — listTools, enableDisable, updateExamples, updateDescription, getToolHealth, manageEdges, perTenantOverride.
10. **`asset-promo-admin-service.ts`** (~250 LOC) — approvePromo, rejectPromo, complianceApprove, markTrusted, suspendTenant, promoAnalytics.
11. **`feature-flag-service.ts`** (~300 LOC) — createFlag, updateFlag, enablePerTenant, enablePerPlan, enablePerVertical, gradualRollout, killSwitch, abTest, flagAnalytics.
12. **`impersonation-service.ts`** (~200 LOC) — startImpersonation (time-limited JWT), endImpersonation, logImpersonatedAction, notifyTenantAfterImpersonation.
13. **`analytics-service.ts`** (~450 LOC) — platformMrr, queryVolume, aiCost, errorRate, funnel, retention, perVertical, perPlan, custom report builder.
14. **`integration-service.ts`** (~300 LOC) — listIntegrations, rotateKey, testWebhook, healthCheck, disableIntegration, deliveryLog.
15. **`onboarding-service.ts`** (~250 LOC) — listOnboardingTenants, assignSpecialist, sendReminder, completeStepOnBehalf, funnelAnalytics.
16. **`compliance-service.ts`** (~400 LOC) — processDsar, exportTenantData (zip all tenant models), deleteTenantData (cascade), gstReturns, certInReport, rbiRefundTat, traiDlt, retentionPolicy.
17. **`notification-service.ts`** (~250 LOC) — sendAdminNotification (in-app + email + Slack), createAlert, acknowledgeAlert, escalate.
18. **`report-service.ts`** (~300 LOC) — scheduleReport, runReport, exportReport, deliverReport, regulatoryReports (GST, DPDP, CERT-In, RBI, TRAI).
19. **`incident-service.ts`** (~250 LOC) — createIncident, acknowledge, resolve, postMortem, certInReporting (6-hour timer).
20. **`reseller-service.ts`** (~200 LOC) — createReseller, updateReseller, revenueShare, listResellerTenants.
21. **`bulk-service.ts`** (~300 LOC) — bulkSuspend, bulkPlanChange, bulkFlagEnable, bulkEmail, bulkCredit, bulkTrialExtend (with dry-run + progress + cancel + super_admin approval).
22. **`kb-service.ts`** (~200 LOC) — createArticle, editArticle, versionHistory, searchArticles (BM25), linkToTicket.

**Total: 22 lib files.**

### 4.4 UI — separate Next.js route group `src/app/admin/`

**Pages:**
- `src/app/admin/layout.tsx` — admin layout with sidebar nav (super_admin sees all; others see RBAC-filtered).
- `src/app/admin/page.tsx` — super admin dashboard (overview).
- `src/app/admin/auth/login/page.tsx` — admin login (email + password + 2FA).
- `src/app/admin/auth/2fa/page.tsx` — 2FA setup.
- `src/app/admin/tenants/page.tsx` — tenant list.
- `src/app/admin/tenants/[id]/page.tsx` — tenant detail.
- `src/app/admin/team/page.tsx` — team management.
- `src/app/admin/support/page.tsx` — support ticket inbox.
- `src/app/admin/support/[id]/page.tsx` — ticket detail.
- `src/app/admin/billing/page.tsx` — billing dashboard.
- `src/app/admin/billing/subscriptions/[id]/page.tsx` — subscription detail.
- `src/app/admin/billing/refunds/page.tsx` — refund approval queue.
- `src/app/admin/billing/reconciliation/page.tsx` — payout reconciliation.
- `src/app/admin/ai-employees/page.tsx` — AI Employee dashboard.
- `src/app/admin/ai-employees/[roleId]/[tenantId]/page.tsx` — per-employee detail.
- `src/app/admin/copilot-tools/page.tsx` — Copilot tool catalogue.
- `src/app/admin/copilot-tools/[slug]/page.tsx` — per-tool detail.
- `src/app/admin/asset-promos/page.tsx` — ASSET promo review queue.
- `src/app/admin/asset-promos/[id]/page.tsx` — per-promo detail.
- `src/app/admin/feature-flags/page.tsx` — feature flag management.
- `src/app/admin/feature-flags/[slug]/page.tsx` — per-flag detail.
- `src/app/admin/audit-log/page.tsx` — audit log.
- `src/app/admin/integrations/page.tsx` — integration management.
- `src/app/admin/integrations/[name]/page.tsx` — per-integration detail.
- `src/app/admin/onboarding/page.tsx` — onboarding management.
- `src/app/admin/onboarding/[tenantId]/page.tsx` — per-tenant onboarding.
- `src/app/admin/compliance/page.tsx` — compliance dashboard.
- `src/app/admin/compliance/dsar/[id]/page.tsx` — DSAR detail.
- `src/app/admin/reports/page.tsx` — reports + scheduled.
- `src/app/admin/incidents/page.tsx` — incident management.
- `src/app/admin/incidents/[id]/page.tsx` — per-incident detail.
- `src/app/admin/kb/page.tsx` — internal KB.
- `src/app/admin/kb/[slug]/page.tsx` — per-article detail.
- `src/app/admin/settings/page.tsx` — admin settings.
- `src/app/admin/notifications/page.tsx` — admin notification center.
- `src/app/admin/approvals/page.tsx` — consolidated approvals queue.

**Total: ~30 admin UI pages.**

Use existing shadcn/ui components + Tailwind CSS 4. Mobile-responsive (admin uses tablet + desktop). Light/dark mode (next-themes — already in the app).

### 4.5 RBAC matrix — 7 roles × 19 sections

| Section | super_admin | admin | support_agent | billing_agent | onboarding_specialist | compliance_officer | engineering |
|---|---|---|---|---|---|---|---|
| Super Admin Dashboard (§3.1) | R/W | R | R | R | R | R | R |
| Tenants (§3.2) | R/W | R | R | R (billing only) | R (onboarding only) | R | R |
| Team Management (§3.3) | R/W | R | — | — | — | — | — |
| Support Tickets (§3.4) | R/W | R/W | R/W | — | — | — | — |
| Billing (§3.5) | R/W | R | — | R/W | — | R | — |
| AI Employees (§3.6) | R/W | R | — | — | — | — | R/W |
| Copilot Tools (§3.7) | R/W | R | — | — | — | — | R/W |
| ASSET Promos (§3.8) | R/W | R/W | — | — | — | R | — |
| Feature Flags (§3.9) | R/W | — | — | — | — | — | R/W |
| Audit Log (§3.10) | R | R | — | — | — | R | R |
| Impersonation (§3.11) | R/W | — | R/W (read-only) | — | R/W (read-only) | — | — |
| Analytics (§3.12) | R | R | R (support) | R (billing) | R (onboarding) | R | R |
| Integrations (§3.13) | R/W | — | — | — | — | — | R/W |
| Onboarding (§3.14) | R/W | R | — | — | R/W | — | — |
| Compliance (§3.15) | R/W | — | — | — | — | R/W | — |
| Notifications + Alerts (§3.16) | R/W | R | R | R | R | R | R/W |
| White-Label (§3.17) | R/W | — | — | — | — | — | — |
| Bulk Operations (§3.18) | R/W (approve) | — | — | — | — | — | — |
| Knowledge Base (§3.19) | R/W | R/W | R/W | R/W | R/W | R/W | R/W |
| Reports (§3.20) | R/W | R | R | R | R | R | R |
| Incidents (cross-link §3.16) | R/W | R | — | — | — | R | R/W |
| Settings (admin global) | R/W | R | — | — | — | — | — |

R = read, R/W = read + write, — = no access.

### 4.6 Multi-tenant data isolation

- All admin queries MUST filter by `tenantId` when accessing tenant data.
- Admin users (`AdminUser`) are SEPARATE from tenant users (`User`) — no shared JWT.
- Admin JWT has `role: "super_admin"|"admin"|...` + `scope: { allowedSections, allowedVerticals, maskedPII }`.
- Impersonation JWT has `impersonatedBy: adminUserId` + `tenantId` + `expiresAt` (max 60 min) + `writeMode`.
- All admin actions log to `AdminAuditLog` (adminUserId + actionType + targetTenantId + reason + IP + userAgent).
- PII access log: when admin views tenant PII (phone, email, parentPhone, GSTIN, PAN), log to `AdminAuditLog` with `actionType: "pii_access"`.
- Masked PII: support_agent sees `+91 98220 ***23` unless explicitly unmasked (with reason + audit).

### 4.7 Security

- Admin password policy: min 12 chars + 1 uppercase + 1 number + 1 symbol + not in breach database (HaveIBeenPwned API).
- 2FA mandatory for super_admin + billing_agent + compliance_officer (TOTP via Google Authenticator).
- Admin session: 8-hour expiry + refresh token (7-day) + idle timeout (30 min).
- IP allowlist per admin role (super_admin can configure IP ranges for billing_agent + compliance_officer).
- Rate limiting: admin API 100 req/min per admin user.
- API key management: admin API keys for programmatic access (with scopes + expiry + last-used).
- Encryption at rest: all admin PII (email, password hash) encrypted via AES-256-GCM.
- Encryption in transit: TLS 1.3 + HSTS + cert pinning for mobile.
- Secrets management: Razorpay/WhatsApp/Instagram/Firebase keys in env vars (encrypted at rest via KMS).
- Backup + DR: daily DB backup + weekly backup test restore + 30-day retention.

---

## 5. Phase-wise Breakdown (4 phases)

### Phase 1 — Foundation + Super Admin Dashboard (~6 000 LOC, 6-8 weeks)

**Objective:** Build the admin auth (separate from tenant auth) + RBAC + super admin dashboard + tenant management + team management + audit log.

**Deliverables:**
- All 25 new `Admin*` Prisma models (schema + db:push).
- Admin auth: separate JWT + 2FA + RBAC + IP allowlist + password policy.
- Super admin dashboard (overview + MRR + query volume + AI cost + error rate + integration status + pending approvals).
- Tenant management (list + detail + suspend/reactivate/cancel + health + feature flags + AI budget).
- Team management (invite + roles + permissions + deactivate + session revoke).
- Audit log (writeAdminAuditLog on every action + query + export).
- 6 test files (~180 assertions):
  - `tests/admin-auth.test.ts` — login + 2FA + RBAC + IP allowlist + session revoke.
  - `tests/admin-tenant.test.ts` — list + detail + suspend + reactivate + cancel + impersonate + delete + health.
  - `tests/admin-team.test.ts` — invite + accept + edit + deactivate + revoke sessions + role change.
  - `tests/admin-audit-log.test.ts` — write + query + export + PII access log + retention.
  - `tests/admin-rbac.test.ts` — permission matrix enforcement (7 roles × 19 sections).
  - `tests/admin-dashboard.test.ts` — overview metrics (MRR, ARR, churn, query volume, AI cost, error rate).

**Acceptance criteria:**
- `bun run db:push` succeeds with 25 new `Admin*` models.
- `bun run lint` — 0 errors.
- All 6 test files pass (~180 assertions).
- Dev server compiles + admin login flow works end-to-end.
- Super admin dashboard loads in < 2 seconds.
- All admin actions are audit-logged.

### Phase 2 — Support + Billing + Onboarding + Compliance (~7 000 LOC, 6-8 weeks)

**Objective:** Build support ticketing + billing admin + onboarding management + compliance + impersonation.

**Deliverables:**
- Support ticketing (inbox + ticket detail + conversation + SLA + round-robin + canned responses + CSAT + KB integration).
- Billing (subscriptions + refunds + credits + prorate + Razorpay config + reconciliation + GST invoices + dunning + add-on catalog).
- Onboarding management (list + assign + remind + complete-on-behalf + funnel analytics).
- Compliance (DSAR + data export + data deletion + DPDP 30-day grace + GST returns + CERT-In + RBI + TRAI + retention).
- Impersonation (time-limited JWT + read-only by default + audit log + tenant notification).
- 5 test files (~200 assertions):
  - `tests/admin-support-ticket.test.ts` — create + assign + resolve + escalate + SLA + CSAT + canned responses.
  - `tests/admin-billing.test.ts` — change plan + prorate + refund + credit + waive + extend trial + reconciliation + GST invoice.
  - `tests/admin-onboarding.test.ts` — list + assign + remind + complete-on-behalf + funnel analytics.
  - `tests/admin-compliance.test.ts` — DSAR + data export + data deletion + 30-day grace + GST returns + CERT-In + RBI + TRAI.
  - `tests/admin-impersonation.test.ts` — start + end + read-only + write mode + audit + tenant notification.

**Acceptance criteria:**
- Refund TAT ≤ 7 working days (RBI mandate).
- DPDP DSAR TAT ≤ 30 days.
- CERT-In reporting TAT ≤ 6 hours.
- All billing actions RBAC-gated + audit-logged.
- Impersonation read-only by default; write mode requires super_admin approval.

### Phase 3 — AI + Copilot + ASSET + Feature Flags (~6 000 LOC, 5-7 weeks)

**Objective:** Build AI Employee admin + Copilot tool catalogue + ASSET promo compliance + feature flag management.

**Deliverables:**
- AI Employee admin (list + ROI + config overrides + tick monitor + learning loop health + budget + supervisor logs).
- Copilot tool catalogue admin (list + enable/disable + examples + description + health + edges + per-tenant overrides).
- ASSET promo review queue (approve/reject + compliance + trusted-tenant + suspension + reports).
- Feature flag management (CRUD + per-tenant + per-plan + per-vertical + gradual rollout + A/B + kill switch + audit).
- 5 test files (~200 assertions):
  - `tests/admin-ai-employee.test.ts` — list + ROI + config + tick monitor + learning + budget + supervisor.
  - `tests/admin-copilot-tool.test.ts` — list + enable/disable + examples + description + health + edges + overrides.
  - `tests/admin-asset-promo.test.ts` — review queue + approve/reject + compliance + trusted + suspended + reports.
  - `tests/admin-feature-flag.test.ts` — CRUD + per-tenant + per-plan + per-vertical + gradual + A/B + kill switch + audit.
  - `tests/admin-ai-governance.test.ts` — combined AI governance (Stripe's "agent-tagged restricted keys" pattern from RESEARCH.md §1.1).

**Acceptance criteria:**
- AI Employee ROI dashboard loads in < 3 seconds.
- Live tick monitor updates in < 2 seconds (WebSocket).
- Copilot tool list loads in < 3 seconds for 1 652 tools (paginated).
- Feature flag kill switch is instant (< 5 seconds).
- All actions are audit-logged.

### Phase 4 — Analytics + Integrations + Reports + Incidents + White-Label (~6 000 LOC, 5-7 weeks)

**Objective:** Build analytics dashboards + integration management + reports + incident management + white-label reseller + internal KB.

**Deliverables:**
- Analytics dashboards (platform + per-vertical + per-plan + funnel + retention + AI cost + error monitoring + real-time + custom report builder).
- Integration management (list + rotate key + test webhook + per-tenant status + delivery log + POS connectors).
- Reports (scheduled + on-demand + custom report builder + delivery + regulatory reports).
- Incident management (create + acknowledge + resolve + post-mortem + 6-hour CERT-In timer + on-call + Slack integration).
- White-label admin branding (resellers + revenue share + custom domain + branding applied to admin portal + emails + WhatsApp + parent portal).
- Internal KB (articles + search + categories + version history + link to tickets + canned responses).
- 5 test files (~200 assertions):
  - `tests/admin-analytics.test.ts` — platform + per-vertical + per-plan + funnel + retention + AI cost + errors + realtime + custom report.
  - `tests/admin-integration.test.ts` — list + rotate key + test webhook + per-tenant + delivery log + disable.
  - `tests/admin-report.test.ts` — scheduled + on-demand + custom + delivery + regulatory (GST, DPDP, CERT-In, RBI, TRAI).
  - `tests/admin-incident.test.ts` — create + acknowledge + resolve + post-mortem + CERT-In 6-hour + on-call.
  - `tests/admin-white-label.test.ts` — reseller CRUD + branding applied + revenue share + payout.

**Acceptance criteria:**
- All analytics pages load in < 3 seconds.
- Integration key rotation completes in < 30 seconds.
- Reports < 10 seconds for 1 000 rows.
- Incident 6-hour CERT-In timer enforced.
- Reseller branding applied to admin portal + emails + WhatsApp + parent portal.

---

## 6. Non-Goals (explicitly out of scope)

- Not building a mobile app for admin (responsive web only — admins use desktop/tablet).
- Not building a public API for admin (admin API is internal-only — admin API keys for programmatic access are super_admin only).
- Not replacing the existing tenant dashboard — admin panel is a SEPARATE Next.js route group at `/admin`.
- Not implementing ML-based anomaly detection for alerts (rules-based for v1; ML in v2).
- Not implementing a full BI tool — admin analytics are pre-built dashboards + CSV export only.
- Not implementing SOC 2 / ISO 27001 certification in v1 (document the path to compliance).
- Not building a status page (public) — v2 feature.
- Not building SSO/SAML for admin login — v2 feature (v1 uses email + password + 2FA).
- Not building SCIM for admin team provisioning — v2 feature.
- Not building a Slack bot for admin actions — v2 feature (v1 uses Slack webhooks for alerts only).

---

## 7. Risks + Mitigations

- **Admin panel is a single point of failure** — if admin panel goes down, team can't operate. Mitigation: admin panel deployed separately + 99.9% SLA + status page (v2) + DR runbook.
- **Admin PII access abuse** — admins could misuse PII access. Mitigation: full audit log + PII access log + masked PII by default + 2FA + IP allowlist + quarterly access review.
- **Impersonation abuse** — support agent could impersonate tenants to make changes. Mitigation: read-only by default + time-limited (60 min max) + tenant email notification + super_admin approval for write mode.
- **Feature flag misconfiguration** — a wrong flag change could break all tenants. Mitigation: gradual rollout (5% → 25% → 50% → 100%) + kill switch + super_admin approval for global changes + audit log.
- **Bulk operation errors** — a wrong bulk action could affect thousands of tenants. Mitigation: dry-run mode + super_admin approval + progress tracking + cancel mid-operation + audit log.
- **DPDP non-compliance** — failure to handle DSARs within 30 days = ₹250 crore fine. Mitigation: DSAR queue with SLA tracking + auto-escalation + compliance officer dashboard + 72-hour breach notification workflow.
- **RBI non-compliance** — refund TAT > 7 days = penalty. Mitigation: refund SLA dashboard + auto-escalation + 7-day TAT tracking.
- **CERT-In non-compliance** — failure to report cyber incident within 6 hours = penalty. Mitigation: incident management with 6-hour SLA + auto-creation of CERT-In report template + Annexure I/II/III generators.
- **Admin JWT leak** — if admin JWT leaks, attacker has full platform access. Mitigation: 8-hour expiry + IP allowlist + 2FA + instant revocation (tokensInvalidAt).
- **Reseller abuse** — reseller could onboard competing tenants or violate terms. Mitigation: reseller agreement (legal) + revenue share audit + super_admin can suspend reseller at any time.

---

## 8. Phase Plan Summary

| Phase | LOC | Weeks | New models | New routes | New lib files | New UI pages | Test files | Assertions |
|---|---|---|---|---|---|---|---|---|
| Phase 1 — Foundation + Super Admin | ~6 000 | 6-8 | 25 | ~30 | 6 | 7 | 6 | ~180 |
| Phase 2 — Support + Billing + Onboarding + Compliance | ~7 000 | 6-8 | 0 | ~30 | 7 | 9 | 5 | ~200 |
| Phase 3 — AI + Copilot + ASSET + Flags | ~6 000 | 5-7 | 0 | ~25 | 4 | 5 | 5 | ~200 |
| Phase 4 — Analytics + Integrations + Reports + Incidents + White-Label | ~6 000 | 5-7 | 0 | ~25 | 5 | 9 | 5 | ~200 |
| **Total** | **~25 000** | **22-30** | **25** | **~110** | **22** | **30** | **21** | **~780** |

**Cumulative deliverables:**
- 25 new `Admin*` Prisma models.
- ~110 new admin API routes (extending existing 17 → 127 total).
- 22 new admin lib files under `src/lib/admin/`.
- ~30 new admin UI pages under `src/app/admin/`.
- 21 new test files with ~780 assertions.
- RBAC matrix: 7 admin roles × 19 sections.
- Compliance: DPDP (30-day DSAR + 72-hour breach) + GST (e-invoice + GSTR-1/3B/9) + CERT-In (6-hour incident) + RBI (7-day refund) + TRAI (DLT + NDNC).
- White-label reseller support with revenue share.

---

## 9. End of PRD v1

This PRD is the comprehensive specification for the MindStack AI Admin Panel. The next agent (ADMIN-PANEL-PHASE1-IMPL) should execute Phase 1 directly from this PRD without needing to re-research.

**Companion documents:**
- `/home/z/my-project/backups/ADMIN-PANEL-20261012/INVENTORY.md` — full codebase inventory (1 639 lines).
- `/home/z/my-project/backups/ADMIN-PANEL-20261012/RESEARCH.md` — industry research + India compliance (992 lines).

**Next action:** Run Phase 1 implementation prompt (to be written in the next session).
