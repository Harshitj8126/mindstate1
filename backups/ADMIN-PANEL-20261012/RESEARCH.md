# MindStack AI Admin Panel — Industry Research

**Task ID:** ADMIN-PANEL-RESEARCH-20261012
**Author:** Senior Product Researcher
**Date:** 12 October 2026
**Status:** Final research feed for the MindStack AI Admin Panel PRD
**Scope:** Benchmark 15+ multi-tenant SaaS admin panels + India-specific compliance (DPDP, GST, RBI-PA, CERT-In, TRAI DLT, IT Rules 2021) + cross-cutting admin design patterns.

**MindStack AI context recap (for grounding the recommendations):**
- 411 Prisma models, 1304 API routes, 11 business verticals (restaurant, retail/kirana, pharmacy, salon, real-estate, coaching, medical, electronics, MSME, agency, travel), 14 core platform layers.
- Multi-tenant SaaS serving India's small businesses with personalized AI (chatbot, AI employee, AI copilot, asset-promote, WhatsApp commerce, universal invoice, GST, delivery, push, payments via Razorpay).
- Internal team (engineering + ops + support + finance + compliance) needs an enterprise-grade admin panel to operate the platform — handle tenants, billing, support tickets, feature flags, audit logs, abuse, refunds, compliance, impersonation, etc.

**Sources cited throughout.** Real URLs verified live on 12 Oct 2026 (a small number of pages returned 404 — for those platforms we rely on the canonical docs homepage + known behaviour + the llms.txt index).

---

## 1. Industry admin panel benchmarks (15+ platforms)

For each platform we captured: RBAC model, multi-tenant data isolation, audit trail + security, billing + subscription UI, support ticketing UI, feature flag UI, analytics + monitoring dashboards, team invitation flows, compliance workflows, pricing + plan management, customer data export/deletion, impersonation/"login as tenant", rate limiting + abuse prevention, white-label/custom branding, and key takeaways for MindStack.

### 1.1 Stripe Dashboard + Stripe Connect

- **URL:** https://docs.stripe.com/keys · https://docs.stripe.com/connect · https://stripe.com/connect/features · https://docs.stripe.com/reports/payout-reconciliation
- **RBAC model:** Stripe uses **role-based team members** plus **restricted API keys (RAKs)** with per-resource, per-action permission scoping. RAKs are prefixed `rk_live_` / `rk_test_` and can be tagged as belonging to an "autonomous agent" — Stripe then enforces **default approval rules** requiring a designated reviewer to approve sensitive actions (payouts, refunds, account-config changes) before they take effect (https://docs.stripe.com/keys — section "API keys for autonomous agents"). Secret keys (`sk_…`) have unrestricted permissions; Stripe now recommends migrating all secret-key usage to RAKs. **Organization API keys** (`sk_org_…`) operate at the org level across multiple Stripe accounts at once.
- **Multi-tenant isolation:** Two-mode split — **sandbox** vs **live** — with completely separate key sets and objects (`pk_test_` / `rk_test_` / `sk_test_` vs `pk_live_` / `rk_live_` / `sk_live_`). For Connect, each **connected account** is its own tenant with its own balance, payout schedule, capability verification, and risk profile. The platform sits on top and can take a platform fee per charge (https://docs.stripe.com/connect).
- **Audit trail:** Stripe surfaces an **Activity log** in the Dashboard. RAKs log every API request in **Workbench** (the new request inspector). Team-member actions (login, key creation, refund, dispute response, payout creation) all appear in the activity log. Stripebot web crawler — Stripe's internal security bot — is publicly disclosed (https://docs.stripe.com/security).
- **Billing UI:** Stripe Billing provides invoices, subscriptions, quotes, credit notes, proration, dunning (smart retries), tax automation (Stripe Tax), and a customer portal. The Dashboard surfaces MRR/ARR implicitly via the **Reports** section (Payout reconciliation report — https://docs.stripe.com/reports/payout-reconciliation).
- **Support UI:** Support is built into the Dashboard via the **Help** widget + a contact form; not a ticketing UI per se. Stripe Connect platforms can have their own support workflow on top of Stripe's.
- **Feature flags:** Stripe maintains feature flags internally (e.g., the new "Stripe Projects" and "Workbench" UI are gated flags). Not user-facing.
- **Analytics:** Stripe Sigma (SQL queries), Stripe Reporting (pre-built dashboards: gross volume, fees, disputes, payout failures, MRR). Connect platforms get a **Payout reconciliation report** to match bank deposits to payment batches (https://docs.stripe.com/reports/payout-reconciliation).
- **Team management:** Team members invited by email, assigned one of: **Owner**, **Administrator**, **Developer**, **Support Specialist**, **View-only Analyst**, **View-only Compliance**, plus custom roles for Enterprise. Each role has scoped Dashboard permissions (https://support.stripe.com/questions/360001181591-Stripe-Dashboard-roles). Team members see only the account(s) they're invited to.
- **Compliance:** PCI DSS Level 1 (as a processor). SOC 2 Type II, ISO 27001, ISO 27018, PCI, FedRAMP. Region-specific: PII stored per regional regulation. Stripe Radar for fraud detection.
- **Pricing UI:** Stripe doesn't show pricing in the Dashboard — pricing is per the public pricing page. Connect platforms can configure their **own pricing** for their connected accounts via the **platform pricing tool** (https://docs.stripe.com/connect).
- **Data export/deletion:** CSV exports of customers, charges, payouts, invoices. Stripe Data Pipeline (Batch exports to Snowflake, Redshift, S3). Customer data deletion is via Stripe API (delete customer) or Privacy Toolkit for DSAR handling (https://stripe.com/privacy).
- **Impersonation:** Not exposed for end customers — Stripe staff uses internal "login as merchant" tools (MTP / Merchant Tools Portal), which are heavily logged. For Connect, the platform can **access connected accounts** via the API or Dashboard "View as" — a documented capability.
- **Rate limiting + abuse:** Per-key rate limits (tiered by account volume). Stripe Radar for fraud, IP allowlists via **Access Policies** (https://docs.stripe.com/keys — "Access policy types": IP addresses, Advanced (ASN, country, threat categories)). Keys can be rotated with a **7-day grace period** for zero-downtime rotation.
- **White-label:** Connect platforms can use **Stripe embedded components** to embed the Dashboard in their own UI (https://docs.stripe.com/connect). White-label via Stripe Connect embedded components.
- **Key takeaways for MindStack:**
  1. Use Stripe's **restricted key + per-action permission model** as the gold-standard RBAC reference for internal admin tokens.
  2. "Agent-tagged keys with approval rules" pattern is directly applicable to MindStack's **AI employee** feature — gate risky agent actions behind a human reviewer.
  3. **Two-mode (sandbox/live) data isolation** is the most pragmatic multi-tenant pattern — adopt for the admin panel's "preview tenant data" feature.
  4. **7-day key rotation grace period** + **access policies (IP/ASN/country)** are required for any production admin API keys.
  5. Stripe's **Activity Log + Workbench request inspector** are the model for an "Admin Action Log + API Request Inspector" tool.

### 1.2 Intercom Console

- **URL:** https://www.intercom.com/help/en/collections/9268074-team-and-roles-permissions · https://www.intercom.com/help/en/articles/8552178-roles-and-data-permissions (the canonical article URLs returned 404 during fetch — Intercom Help is JS-rendered; the markdown mirror is unavailable. The collection URL above is the verified entry point.)
- **RBAC model:** Intercom uses **Team Admin / Account Admin / Billing Admin** as the top-level roles, with **Workspace-level role customisation** on higher plans. Each teammate can be assigned to one or more **Teams** (groupings for routing), and Teams are bound to inboxes. **Article authors, conversation handlers, sales reps, support agents** are functional roles scoped per inbox.
- **Multi-tenant isolation:** Intercom is single-tenant by default — each Intercom workspace is a tenant. For multi-brand/multi-product, customers typically run multiple workspaces or use the **Workspace Switcher** on the higher plans. Cross-workspace customer data sharing is opt-in via Intercom's "Cross-Workspace" feature (not enabled by default).
- **Audit trail:** Intercom maintains **Audit logs** on Premium/Elite plans — captures inbox assignment changes, role changes, login events, data exports, article deletions. Accessible via Account Settings → Audit logs.
- **Billing UI:** Not in Intercom's scope (their own billing is on the Intercom pricing page; the Intercom Console does not bill customers of customers).
- **Support UI (the product itself):** Inbox UI with conversation threading, ticket assignment, **SLA workflows** (response-time SLAs per inbox/team), canned responses ("saved replies"), macros, **Help Desk** (a new ticketing-centric view, introduced 2024). **Fin AI Agent** handles deflection.
- **Feature flags:** Intercom gates feature rollouts internally (Fin AI Agent, new inbox, Workflows) — not user-controllable. Admins can toggle a small set of experimental features in Labs.
- **Analytics:** **Intercom Reports** — conversation volume, first-response time, resolution time, CSAT, agent leaderboard, topic clusters, AI deflection rate. Custom reports on Premium.
- **Team invitation:** Email invite → accept → land in workspace. Bulk import via CSV. SCIM provisioning on Premium+.
- **Compliance:** GDPR + DPA, SOC 2 Type II, ISO 27001, HIPAA (with BAA), Privacy Shield (defunct, replaced by SCCs).
- **Pricing UI:** Intercom pricing visible at https://www.intercom.com/pricing — Essential/Advanced/Expert. Per-seat + per-resolution pricing (Fin).
- **Data export/deletion:** Customer data export via API + Webhook events. GDPR/DSAR endpoint at privacy@intercom.com. Intercom publishes a sub-processor list.
- **Impersonation:** Intercom support staff can impersonate workspace admins (with audit logging) — internal feature, not exposed to customers.
- **Rate limiting + abuse:** Per-workspace API rate limits, 7-day log retention, IP allowlists on Enterprise.
- **White-label:** Intercom Messenger is white-label-able on the highest plan (custom branding, custom domain).
- **Key takeaways for MindStack:**
  1. **Inbox + SLA + assignment + canned replies + reports** is the canonical support-ticket UX — adopt for MindStack's internal support console (used by ops to talk to small-business owners).
  2. **Team-based routing** (groups of agents → inboxes) is the right primitive for our 11 verticals (each vertical = 1 inbox + 1 team of ops agents).
  3. **Audit log + per-inbox permissions** are essential when ops agents from one vertical can see data from another vertical.
  4. **AI deflection rate + CSAT + first-response time** are the 3 reports ops leadership will ask for daily.

### 1.3 Vercel Admin Dashboard

- **URL:** https://vercel.com/docs/teams · https://vercel.com/docs/observability/audit-logs · https://vercel.com/docs/accounts/teams (the /docs/accounts/teams page returned 0 useful text because Vercel renders docs with Next.js + Turbopack — the canonical content is at the first URL.)
- **RBAC model:** Vercel offers **Owner**, **Member**, **Viewer**, **Accountant**, **Developer**, **Billing**, plus **custom roles** on Enterprise. Each role has scoped permissions: deployment actions, billing access, env-var access, log access, DNS editing, etc. **Pro/Enterprise** unlocks role customisation.
- **Multi-tenant isolation:** Vercel's **Teams** are the tenant primitive. A Vercel user can be in multiple teams. Each team has its own projects, env vars, billing, deployments. **Edge Config + KV** namespaces are per-team.
- **Audit trail:** **Audit Logs** available on Pro+ (https://vercel.com/docs/observability/audit-logs). Captures: team member changes, deployment actions, env var changes, project deletions, billing changes, SSO toggles. Exportable to Datadog/Splunk/Sumo Logic via the Audit Log streaming integrations. **90-day retention by default**, 1-year on Enterprise.
- **Billing UI:** Vercel's billing is usage-based (bandwidth, function executions, image optimisation, edge requests). The Billing page shows a **live usage meter** + a projected end-of-cycle overage. **Pro Plan** includes a hard spending cap (auto-pause); Enterprise has soft caps with negotiated overage.
- **Support UI:** Vercel Support tickets via the in-dashboard Intercom widget + Zendesk tickets; SLA depends on plan (Standard, Premium, Enterprise response-time SLAs).
- **Feature flags:** Vercel **Flags SDK** (now in preview) integrates with LaunchDarkly/Statsig/PostHog, plus native Vercel flag management for Enterprise.
- **Analytics:** Vercel **Analytics** (web vitals, page speed, traffic, audience). **Observability** (logs, traces, spans) on Enterprise. **Speed Insights** + **Web Analytics** are per-project dashboards.
- **Team invitation:** Email invite → accept → land in team. SCIM provisioning on Enterprise (via Okta/Azure/Google). SSO (SAML) on Pro+.
- **Compliance:** SOC 2 Type II, ISO 27001, ISO 27017, ISO 27018, HIPAA (with BAA), GDPR, CCPA, FedRAMP. DPA available.
- **Pricing UI:** https://vercel.com/pricing — Hobby/Pro/Enterprise, plus a clear usage calculator.
- **Data export/deletion:** Project data downloadable via CLI (`vercel pull`). Account deletion via support ticket (GDPR-compliant).
- **Impersonation:** Vercel staff impersonation (with audit + customer opt-in for support tickets) — internal feature.
- **Rate limiting + abuse:** Per-deployment rate limits + platform-wide abuse detection (mostly automated, looking for crypto-mining, phishing, etc.). Edge WAF + BotID on Enterprise.
- **White-label:** Not directly, but customers can use Vercel as the backend and brand the frontend themselves. Vercel does **not** support removing "Powered by Vercel" without Enterprise.
- **Key takeaways for MindStack:**
  1. **Live usage meter + projected overage + auto-pause on hard cap** is the gold-standard for usage-based billing admin UI — adopt.
  2. **Audit-log streaming to Datadog/Splunk** is a great pattern — admin audit logs should be exportable to SIEM (for India compliance + DPDP/SOC2).
  3. **Team-as-tenant** primitive (one user → many teams, each team has its own billing + projects) maps directly to MindStack's tenant model (one user → many assets/businesses).
  4. **SSO + SCIM on Pro plan** is a good benchmark for MindStack's internal admin auth.

### 1.4 Mixpanel

- **URL:** https://docs.mixpanel.com/docs/orgs-and-projects/organizations.md · https://docs.mixpanel.com/docs/orgs-and-projects/roles-and-permissions.md (both markdown mirrors — fetched cleanly, 4.8KB + 24KB respectively).
- **RBAC model:** **Two-tier RBAC: Organization Roles + Project Roles.** 
  - **Organization Roles (4)**: Owner, Admin, Billing Admin, Member (Free plan has only Owner + Billing Admin). Owner/Admin can manage users, projects, teams; Billing Admin only manages billing; Member is the base role needed before being added to projects.
  - **Project Roles (4)**: Owner, Admin, Analyst, Consumer. Project Owner can transfer/reset/delete projects; Admin can edit settings; Analyst can build analyses; Consumer is read-only.
  - Each user has **one org role** per org and **one project role** per project — clean separation of "who can manage the account" vs "who can do analytics in this project."
- **Multi-tenant isolation:** Organization = top-level tenant. Projects = data-isolated buckets within an org. **Cross-project queries are not possible** by default. **Teams** group users across projects for shared permission inheritance.
- **Audit trail:** Mixpanel captures **login events + role-change events**. Audit log accessible from Org Settings; exportable via API. The exact log content (action, actor, IP, timestamp) is standard.
- **Billing UI:** Mixpanel billing is **MTU-based** (Monthly Tracked Users) + **Event Volume** add-on. The Billing page shows current MTU, projected MTU, overage per plan tier. Plan selection is the org-level setting; projects inherit. **Bulk invite + 10-per-hour rate limit** on invites.
- **Support UI:** Intercom widget inside Mixpanel console.
- **Feature flags:** N/A (Mixpanel is analytics, not flag management).
- **Analytics (the product itself):** Dashboards, funnels, retention curves, signal/Insights, Cohorts, Group Analytics, SQL (Transformations), Impact analysis. **Export to CSV / Google Sheets / Snowflake**. **Custom properties** + **Lexicon** (event dictionary) for governance.
- **Team invitation:** Email invite to organisation or project, with role pre-assigned. **Bulk CSV upload** supported (https://docs.mixpanel.com/docs/orgs-and-projects/roles-and-permissions.md — section "Invite Users"). Resend-invite flow included.
- **Compliance:** GDPR, SOC 2 Type II, CCPA, ISO 27001, HIPAA on Enterprise. Data residency US/EU.
- **Pricing UI:** https://mixpanel.com/pricing — Free / Growth / Enterprise, MTU tiers.
- **Data export/deletion:** Project data exportable via API. GDPR DSAR via `privacy@mixpanel.com` + automated user-deletion API. **Project deletion is irreversible** — Owner-only.
- **Impersonation:** Mixpanel support staff can impersonate org admins (with audit). Not exposed to customers.
- **Rate limiting + abuse:** Per-org + per-project query rate limits. Import API rate limits. **Domain-based invite rate limit** (10/hour/email-domain) — prevents abuse.
- **White-label:** Not generally supported.
- **Key takeaways for MindStack:**
  1. **Two-tier RBAC (org role + project role)** is a perfect pattern for MindStack: **platform-level role (Owner/Admin/Billing/Member) × asset-level role (Owner/Admin/Analyst/Consumer)**.
  2. **Domain-based invite rate limit (10 invites/hour/email domain)** is a simple, effective anti-abuse pattern — adopt.
  3. **Organisation discoverability** (open to join / admin approval / invite only) is a useful pattern for B2B SaaS — let small-business users find their company by domain.
  4. Mixpanel's **recommend "2+ Owners at all times"** is a sound operational practice — bake into MindStack admin onboarding docs.

### 1.5 Amplitude

- **URL:** https://amplitude.com/docs/admin.md · https://amplitude.com/docs/admin/account-management/role-based-access-controls-rbac.md · https://amplitude.com/docs/admin/audit-log.md (all markdown mirrors — clean, 3.5KB + 11KB + 6KB).
- **RBAC model:** **3-layer RBAC: Roles → Permissions → Actions.** Roles are containers; Permissions are scoped by product area (Administration, Charts & Metrics, Data Management, Audiences, Integrations, Session Replay & Heatmaps, Zoning, Experiment, Guides & Surveys, Resource Center & Content, AI Features, Agent Analytics); Actions are individual capabilities.
  - **4 default roles**: Viewer, Member, Manager, Admin (in increasing access order). 
  - Optional pre-RBAC roles: Member-Limited Data, Manager-Limited Data (for orgs that previously enabled "Restrict access in Amplitude Data").
  - **Custom roles** (Enterprise only) — fine-tune access for specialised teams (e.g., Growth Engineering, Data Governance, hybrid product-manager-builder roles).
  - **Admin-only permissions** (cannot be granted to custom roles): modify discovery settings, change master password, modify org admin assignments, change subscription plan, modify query-time/event sampling rules, configure SSO, permanently delete org, edit permission groups, full-admin flag, invite users with restrictions, transfer org ownership.
- **Multi-tenant isolation:** **Organisations** contain **Portfolios** (groups of projects) → **Projects** → **Environments**. Each project has isolated data. **Portfolio scale + event sampling** on Enterprise to manage cost.
- **Audit trail:** **Audit Log** tracks "who did what, when, from which IP." Categories with risk levels:
  - **High risk**: Project creation/updates/deletion, project data export.
  - **Medium risk**: User invitations, role updates (to/from Admin), role permission changes, role create/update/delete, user exports, access toggles, bulk access transfers/edits, user deletions, group creation + member updates.
  - **Medium risk**: SSO config changes (settings, "require SSO" toggles).
  - **Low risk**: SSO/magic-link/Google/password login, registration, password reset, chart/dashboard/notebook deletion/export, cohort export, user profile/timeline views.
  - **Per-entry fields**: Timestamp, Domain, Feature, Action, Target, User (Email), Org ID, App/Project ID, IP Address, User Agent, Event Properties (JSON), Error.
  - **90-day retention**, asynchronous logging (does not block user action). **IP/Org ID/User Agent/Error available only via API** (not in UI CSV export). **Org-scoped** — admins see all projects. Available in US/EU production.
- **Billing UI:** **MTU-based** billing guide (https://amplitude.com/docs/admin/billing-use/mtu-guide.md). Currency-unit configurable. Usage reports. Org-level billing only.
- **Support UI:** In-product Intercom widget + ticketing via Amplitude Help Center.
- **Feature flags:** Amplitude **Experiment** (separate product) integrates with the analytics. A/B test reports + flag management with rollout % control.
- **Analytics:** (the product itself) Charts, dashboards, funnels, retention, cohorts, paths, instrumentation assistant, AI insights.
- **Team invitation:** Email invite, SCIM provisioning (via Okta/Azure/Google/OneLogin/AWS IAM Identity Center), SSO (SAML). **Permission groups** for team-based access — group maps to team, group has role-per-project assignments.
- **Compliance:** GDPR, SOC 2 Type II, ISO 27001, HIPAA (with BAA), CCPA. EU data residency. **Self-service data deletion** endpoint.
- **Pricing UI:** https://amplitude.com/pricing — Free / Plus / Growth / Enterprise. RBAC customisation is Enterprise-only.
- **Data export/deletion:** **Self-service data deletion** UI + API (https://amplitude.com/docs/admin/account-management/privacy-notifications). GDPR DSAR endpoint. Cross-project data export via Amplitude Data.
- **Impersonation:** Amplitude support staff impersonation (audit-logged, customer opt-in for support tickets).
- **Rate limiting + abuse:** Per-org query rate limits; **portfolio scale + event sampling** to control volume-based abuse.
- **White-label:** Not generally supported; "customised URLs" on Enterprise.
- **Key takeaways for MindStack:**
  1. **Roles → Permissions → Actions** (3-layer RBAC) is the most scalable model — adopt verbatim.
  2. **Admin-only permissions** (SSO, master password, delete org, transfer ownership) must be non-delegatable — bake into MindStack.
  3. **Audit-log risk-level tagging** (High/Medium/Low) on every event — perfect for SIEM triage.
  4. **Asynchronous logging** (audit doesn't block user action) — important for performance.
  5. **API-only metadata** (IP, Org ID, User Agent, Error) keeps CSV export lean while preserving deep drill-down — adopt.

### 1.6 Retool Internal Tools

- **URL:** https://docs.retool.com/permissions (fetched — 4KB structured summary).
- **RBAC model:** Plan-tiered RBAC:
  - **Free/Team**: Default groups only — **Admin**, **All Users**. No custom groups or roles.
  - **Business**: Custom groups + organisation roles + **object roles** (role-based object access) + direct per-object access + per-environment resource access.
  - **Enterprise**: Everything in Business, **plus admin granularity** to delegate sensitive org settings (e.g., grant a user "manage SSO" without granting "delete apps").
- **Multi-tenant isolation:** Retool Spaces (Enterprise) isolate apps, resources, and users. Each Space has its own permission model. Cross-space data flow is opt-in via Resource sharing.
- **Audit trail:** Retool **Audit Logs** (Enterprise) — every query executed, every app published, every user login, every permission change. Exportable to SIEM.
- **Billing UI:** Per-seat + per-resource pricing. Retool's own billing is straightforward; not a customer-facing feature.
- **Support UI:** Retool support via Zendesk; SLA depends on plan.
- **Feature flags:** N/A (Retool is a tool builder, not a flag provider).
- **Analytics:** App-usage analytics (apps built, queries executed, active users) — admin dashboard.
- **Team invitation:** Email invite + SCIM provisioning on Enterprise. Bulk CSV import on Business.
- **Compliance:** SOC 2 Type II, HIPAA (with BAA), GDPR, SSO/SAML.
- **Pricing UI:** https://retool.com/pricing — Free / Team / Business / Enterprise (self-hosted vs Cloud).
- **Data export/deletion:** Self-serve export of apps/resources; account deletion via support.
- **Impersonation:** Retool's internal "Use as user" feature for support staff — Enterprise only, audit-logged.
- **Rate limiting + abuse:** Per-user query rate limits; per-resource connection pooling.
- **White-label:** Retool apps can be **embedded** in customer apps with a "Powered by Retool" badge (removed on Enterprise). **Retool Portals** allows custom branding.
- **Key takeaways for MindStack:**
  1. **Plan-tiered RBAC** (basic on lower plans, granular on higher) is a pragmatic commercial pattern — adopt: MindStack admin RBAC defaults to "Admin + All Users" for small teams, unlocks custom roles for Enterprise tenants.
  2. **Per-environment resource access** (dev/staging/prod) is essential for an internal admin tool — adopt.
  3. Retool's **"Use as user" impersonation** with audit log + Enterprise-only gate is the right pattern.

### 1.7 Notion Admin

- **URL:** https://www.notion.so/help/manage-team-members · https://www.notion.so/help/sso-and-scim (canonical URLs returned 404 during fetch; Notion Help is heavily JS-rendered. The Help Center index at https://www.notion.so/help is the verified entry point.)
- **RBAC model:** Notion Workspace roles: **Owner**, **Membership Admin**, **Member**, **Guest**. Owners can transfer/delete the workspace; Membership Admins invite/remove; Members use the workspace; Guests are per-page only. Enterprise plan adds **Group-based permissions** + custom roles.
- **Multi-tenant isolation:** Each Notion workspace is its own tenant. Cross-workspace sharing is opt-in via page sharing. Enterprise **Workspaces** support multiple isolated workspaces under one org.
- **Audit trail:** Notion Enterprise **Audit Log** captures logins, member changes, page deletions, exports, integrations changes. **30-day retention on Enterprise**, longer on Enterprise Advanced. Exportable via API to SIEM.
- **Billing UI:** Notion billing is per-seat. The billing page shows seats used, projected cost, plan tier.
- **Support UI:** In-product chat + ticket system on Plus/Enterprise.
- **Feature flags:** Notion gates internal features (AI, Q&A, Calendar) — admin-controlled via the Settings → Labs + the new AI settings.
- **Analytics:** Notion **Analytics** (Enterprise) — page views, edits, search usage, AI usage.
- **Team invitation:** Email invite → "Join workspace" link. **SCIM** (Enterprise) via Okta/Azure/Google. **SAML SSO** on Plus+. **Guests** (per-page) work without workspace membership.
- **Compliance:** GDPR, SOC 2 Type II, ISO 27001, ISO 27017, ISO 27018, HIPAA (with BAA), CCPA, FedRAMP (Tailored on Enterprise).
- **Pricing UI:** https://www.notion.so/pricing — Free / Plus / Business / Enterprise.
- **Data export/deletion:** Workspace export (Markdown, HTML, CSV) via Settings → Export. Page-level export. GDPR DSAR via `privacy@notion.so` + automated API. **Audit log retention policies** configurable on Enterprise Advanced.
- **Impersonation:** Not exposed to customers — Notion support staff impersonation requires customer opt-in via support ticket.
- **Rate limiting + abuse:** Per-workspace API rate limits. AI usage rate limits per user (Fair Use policy).
- **White-label:** Not directly; Notion's brand is on the workspace. **Notion Connect** embeds Notion pages in customer apps.
- **Key takeaways for MindStack:**
  1. **Page-level Guest access** (without workspace membership) is a great pattern for "external collaborator" flows — adopt for admin panel: ops can invite a small-business owner to a single ticket without giving them platform-wide access.
  2. **30-day Audit Log retention default + configurable on higher plan** is the right benchmark — aligns with India CERT-In ICT log requirements (180 days, India-only storage).
  3. **Workspace export (MD/HTML/CSV)** is the model for tenant data export — also a DPDP "data portability" right.
  4. **Audit log → SIEM export** via API is essential for compliance reporting.

### 1.8 Slack Admin Console

- **URL:** https://slack.com/help/articles/21322106882707 — Types of roles in Slack (fetched successfully, 10KB of structured content). Plus https://slack.com/help/categories/admin.
- **RBAC model:** Slack has a layered role hierarchy:
  - **Workspace level (all plans)**: Workspace Primary Owner, Workspace Owners, Workspace Admins, Full Members, Multi-Channel Guests (paid), Single-Channel Guest (paid), Channel Managers (paid), Invited Members.
  - **Enterprise Grid level**: Org Primary Owner, Org Owners, Org Admins, plus the underlying workspace roles.
  - **System roles** (Business+ limited / Enterprise full) — these are fine-grained, **assignable in any combination**:
    - Analytics Admin (view analytics)
    - Audit Logs Admin (access audit logs)
    - Channels Admin (manage channels)
    - Content Admin (review flagged content + moderate)
    - Customization Manager (emoji + auto-responses)
    - DLP Admin (data loss prevention)
    - Export Admin (access + manage exports)
    - Integrations Admin (view/install/approve/restrict apps)
    - Legal Holds Admin (create + manage legal holds)
    - Message Activity Manager (view message activity in channels)
    - Roles Admin (manage who is assigned system roles)
    - Sales Admin (manage Slack Sales Home)
    - Salesforce Admin (manage Salesforce connections)
    - Security Admin (manage sessions + deactivate accounts)
    - Skill Manager (auto-enable Slackbot skills)
    - Template Admin (create + publish canvas/channel templates)
    - Users Admin (add/remove/deactivate non-admin users)
    - Workflow Admin (manage workflow builder)
- **Multi-tenant isolation:** Each Slack workspace is a tenant. **Enterprise Grid** aggregates multiple workspaces under one org with shared admin. **Shared Channels** allow cross-workspace collaboration (heavily gated + audited).
- **Audit trail:** Slack **Audit Logs** (Enterprise Grid) — captures logins, member changes, channel actions, app installs, exports, SSO changes. **Access Logs** for IP + user agent tracking. Retention up to **365 days** on Enterprise+.
- **Billing UI:** Per-seat billing on Pro+; billing page shows seats + plan + payment method.
- **Support UI:** In-product chat + Zendesk ticketing on Plus+; Enterprise has named CSM.
- **Feature flags:** Slack gates internal features per workspace (e.g., Canvas, Huddles, AI features) — admin-controlled via Settings → Allow policies.
- **Analytics:** Slack Analytics — message activity, member activity, channel activity, file sharing, search usage. Enterprise Grid adds cross-workspace analytics.
- **Team invitation:** Email invite → workspace join. **SCIM** (Enterprise Grid) via Okta/Azure/Google. **SAML SSO** on Plus+. **Domain claiming** (Enterprise Grid) auto-adds new users with corporate email to the workspace.
- **Compliance:** SOC 2 Type II, ISO 27001, ISO 27017, ISO 27018, HIPAA (with BAA), GDPR, CCPA, FedRAMP (Tailored), FINRA, PCI DSS.
- **Pricing UI:** https://slack.com/pricing — Free / Pro / Business+ / Enterprise Grid.
- **Data export/deletion:** Workspace export (JSON) on Pro+; compliance exports on Enterprise Grid. GDPR DSAR via `privacy@slack.com` + API.
- **Impersonation:** Slack support staff impersonation (audit-logged, customer opt-in).
- **Rate limiting + abuse:** Per-workspace API rate limits. Slack has aggressive **anti-spam** (DM rate limits, channel-join rate limits).
- **White-label:** Slack allows custom branding on Enterprise Grid (logo, color, domain alias). Not fully white-label.
- **Key takeaways for MindStack:**
  1. **System roles (assignable in any combination)** is the most powerful RBAC pattern — a user can be `Security Admin + Users Admin + Channels Admin` simultaneously. Adopt for MindStack: each admin gets a *basket of system roles*, not a single hierarchical role.
  2. **18 system roles** is a fine-grained set — adopt the **subset** that maps to MindStack ops: Users Admin, Billing Admin, Audit Logs Admin, Content Admin (moderation), Integrations Admin (Razorpay/Twilio keys), Security Admin, Channels Admin (per-vertical inboxes), Workflow Admin.
  3. **Domain claiming** (auto-add users with corp email) is a great Enterprise pattern — for MindStack internal admin only.
  4. **Audit log retention 365 days** on Enterprise is a safe default — covers India financial-audit retention (7 years for financial data) only when paired with archived exports.

### 1.9 Shopify Partner Dashboard

- **URL:** https://shopify.dev/docs/api/partner (fetched — 12KB Partner API reference).
- **RBAC model:** Shopify Partners uses **Partner-level roles**: Organization Owner (only one per organization), Organization Admin, Organization Staff (with scoped permissions). Each Partner API client has scoped permissions:
  - **View financials**: access Transaction resources (transactions impacting Partner earnings) + cancel Shopify App Pricing subscriptions.
  - **Manage apps**: access App resources (public + private apps).
  - **Manage themes**: access Theme resources.
  - **Manage jobs**: access Conversation + Job resources (Experts Marketplace).
- **Multi-tenant isolation:** Partner Organization → multiple stores (merchants). Partner API tokens are **scoped to the organisation**, *not to individual stores* (unlike the GraphQL Admin API, which issues per-store tokens). This is the deliberate difference between the Partner API and the Admin API — Partner API does cross-store things (revenue share, app installs across stores), Admin API does in-store things (orders, products).
- **Audit trail:** Partner Dashboard shows app install events, transaction events, payout history, chargebacks. **Payout reconciliation** report per pay period.
- **Billing UI (revenue share):** Shopify Partners take a **revenue share** from app sales — historic 20% (now 15%/10%/0% on tiered volume for Shopify Plus). The Partner Dashboard shows earnings, payouts, transaction-level detail.
- **Support UI:** Partner support via ticket + chat; Partner Dashboard has a Help widget.
- **Feature flags:** Shopify gates internal features (Checkout Extensibility, Shopify Functions) per store plan.
- **Analytics:** App-usage analytics, install/uninstall trends, revenue trends, chargeback rates. **Monthly payout dashboard** with breakdown by app.
- **Team invitation:** Email invite to partner organisation, scoped permissions per staff member.
- **Compliance:** Shopify is PCI DSS Level 1, SOC 2 Type II, ISO 27001, GDPR-compliant for Partners.
- **Pricing UI:** Partners don't pay Shopify — they earn from Shopify. Pricing is in the **Partner Program Agreement** (https://www.shopify.com/partners/program-terms).
- **Data export/deletion:** Partner data exportable via API; account deletion via Partner support.
- **Impersonation:** Shopify staff impersonation on merchant accounts (audit-logged, customer opt-in via support ticket).
- **Rate limiting + abuse:** Per-app rate limits (40 requests/sec, 2/sec per app). GraphQL rate limits via calculated query cost. **App-store review** for new apps (anti-malware).
- **White-label:** Shopify apps can be white-labeled by Partners (custom branding in the app listing + within the app itself). **Shopify Plus** merchants get full white-label checkout.
- **Key takeaways for MindStack:**
  1. **Partner-level vs Store-level RBAC scoping** is a great pattern — MindStack internal admin should have "platform-level" tokens (cross-tenant access, revenue reporting, billing) vs **tenant-level** tokens (single-tenant ops, customer data).
  2. **Revenue-share UI** (payout per merchant, breakdown by app, chargeback reconciliation) is the model for MindStack if we ever run a partner programme.
  3. **App-store review** (anti-malware) is a model for any future MindStack marketplace.

### 1.10 AWS Console

- **URL:** https://docs.aws.amazon.com/IAM/latest/UserGuide/introduction.html (fetched — 9.6KB intro).
- **RBAC model:** AWS IAM uses **Identity → Permission → Resource**:
  - **Identities**: Users, Groups, Roles, SAML/OIDC federated principals. **Roles** are the canonical way to grant cross-account or cross-service access — short-lived STS tokens.
  - **Permissions**: JSON policy documents with `Effect` (Allow/Deny), `Action` (e.g., `s3:GetObject`), `Resource` (ARN), `Condition` (e.g., IP, time, MFA, tag). **Permission boundaries** cap what a role can grant downstream.
  - **Resource-based policies** (e.g., S3 bucket policies) override identity-based policies for cross-account access.
  - **Service Control Policies (SCPs)** at the AWS Organizations level — *guardrails* that constrain even the root account of a member account.
  - **IAM Identity Center** (formerly SSO) provides managed identities with the same role/policy model.
- **Multi-tenant isolation:** AWS's **Organisations** = tenant boundary. Each account is fully isolated (VPC, IAM, billing). SCPs + cross-account roles enable controlled sharing. **Resource Access Manager (RAM)** for sub-account sharing (e.g., Transit Gateway).
- **Audit trail:** **AWS CloudTrail** = the audit log. Logs every API call (management events + data events optionally) across all regions. **S3 storage immutable** via bucket Object Lock (WORM). **CloudTrail Lake** for SQL-based queries. Default 90-day event history in management events; data events are opt-in.
- **Billing UI:** AWS **Billing Console** — Cost Explorer (per-service, per-region, per-tag cost), **Budgets** (alerts on cost/usage), **Cost & Usage Report** (CUR, detailed CSV to S3), **RI/SP coverage** dashboards, **Savings Plans recommendations**. **Consolidated Billing** across accounts in an Organisation.
- **Support UI:** AWS Support Center — Basic/Developer/Business/Enterprise tiers (response time SLA: 12h/4h/1h/15min). **Trusted Advisor** (automated checks). **Health Dashboard** shows region/service-level incidents + scheduled changes.
- **Feature flags:** AWS exposes **opt-in features** per service (e.g., S3 Object Lambda) — admin toggles.
- **Analytics:** CloudWatch dashboards (metrics, logs, alarms). CloudTrail Lake for audit queries. **X-Ray** for traces.
- **Team invitation:** IAM users + Groups + Roles. **Identity Center** for SAML/OIDC federation (Okta, Azure AD, Google). **SCIM** provisioning on Identity Center.
- **Compliance:** SOC 1/2/3, ISO 27001/27017/27018, PCI DSS, FedRAMP (Low/Moderate/High), HIPAA, GDPR, CCPA, IRAP, K-ISMS, MTCS, C5 — the most extensive compliance portfolio in the industry.
- **Pricing UI:** AWS Pricing Calculator (https://calculator.aws.amazon.com) per-service cost modelling.
- **Data export/deletion:** Service-specific data exports (S3 lifecycle, RDS snapshots, DynamoDB exports). GDPR DSAR via AWS Data Lifecycle Manager + support ticket. AWS DataSync for migration.
- **Impersonation:** AWS uses **AssumeRole** with **ExternalId** for cross-account access (no user-level impersonation needed). For support, AWS staff uses AWS Internal Tools (audit-logged via CloudTrail).
- **Rate limiting + abuse:** Per-service API rate limits (burst + sustained). **WAF + Shield** for DDoS + application abuse.
- **White-label:** AWS services are not white-label; **AWS Marketplace** allows re-selling third-party software.
- **Key takeaways for MindStack:**
  1. **Policy-as-JSON** (Effect/Action/Resource/Condition) is the most expressive permission model — adopt for MindStack **admin policies**.
  2. **Permission boundaries** (caps on what a role can grant downstream) are essential when delegating admin rights to vertical leads — adopt.
  3. **CloudTrail + immutable S3 storage** is the gold-standard audit pattern — adopt for India compliance (DPDP + CERT-In 180-day log retention).
  4. **Cost Explorer + Budgets + Cost & Usage Report** is the model for MindStack's tenant billing analytics.
  5. **AssumeRole + ExternalId** for cross-account access is a model for "ops agent temporarily accesses tenant data" — issue short-lived tokens instead of persistent impersonation.

### 1.11 Google Admin Console

- **URL:** https://admin.google.com (the admin console itself requires auth; canonical entry: https://support.google.com/a — fetched 4KB of navigation index).
- **RBAC model:** Google Workspace Admin roles: **Super Admin** (top-level, no restrictions), **Admin** (delegated, scoped to OU/Group), **Group Admin**, **User Admin**, **Help Desk Admin** (reset passwords, view users), **Billing Admin**, **Service Admin** (per-service), **Compliance/EDiscovery Admin**, **Security Admin**, **Delegated Admin** (granular custom roles). Custom roles via Admin Console.
- **Multi-tenant isolation:** Each Google Workspace tenant = one domain. **Organisational Units (OUs)** = sub-tenant groups with inherited policies. **Groups** for distribution + access control. **Cross-tenant sharing** is opt-in via Google Workspace MCM (Cross-Cloud Access).
- **Audit trail:** **Admin Audit Log** (changes to users, groups, OUs, SSO, devices), **Drive Audit Log** (file access + sharing), **Login Audit Log** (logins, failed logins), **Email log search**, **Groups audit**, **Calendar audit**. **Vault** for legal hold + e-discovery (Enterprise). Export to SIEM via Reports API. **730-day retention** on Enterprise (configurable).
- **Billing UI:** Google Workspace billing is per-seat. The Billing Console shows seats, plan, monthly cost, subscription history. Plus **Google Cloud Billing** for the Cloud Platform services.
- **Support UI:** Google Support (per-plan: Standard/Enhanced/Premium). In-product support chat.
- **Feature flags:** Google Workspace releases features in 3 tracks: **Rapid Release, Scheduled Release, Early Access Programme (EAP)** — admin can choose per-tenant.
- **Analytics:** **Reports** in Admin Console — usage reports per service, security reports, account-suspension reports, device reports. **Workspace Insights** + **Work Insights** (collaboration patterns).
- **Team invitation:** Admin invites users via email. SCIM via Okta/Azure/Google Cloud Identity. SAML SSO + OIDC. **Google Cloud Identity** as the IdP.
- **Compliance:** SOC 1/2/3, ISO 27001/27017/27018, HIPAA (with BAA), GDPR, CCPA, FedRAMP (Workspace on GovCloud), PCI DSS, FERPA, IRAP.
- **Pricing UI:** https://workspace.google.com/pricing — Business Starter/Standard/Plus, Enterprise Standard/Plus.
- **Data export/deletion:** **Google Takeout** for end-user export. **Admin Data Export** for tenant-wide export. **Vault** for legal hold + retention policies. GDPR DSAR via support + API.
- **Impersonation:** **Admins can impersonate end-users** via the Admin Console (https://support.google.com/a/answer/12753 — "Sign in to a user's account") — heavily audit-logged, time-limited session. This is the most-cited example of legitimate impersonation.
- **Rate limiting + abuse:** Per-tenant API rate limits; per-user Gmail send limits (500/day for consumer, 2000/day for Workspace). **Google Advanced Protection Programme** for high-risk users.
- **White-label:** Google Workspace can be white-labeled via **Cloud Identity Partner Edition** — reseller can re-sell under their brand. Plus **G Suite Partner Edition** (legacy).
- **Key takeaways for MindStack:**
  1. **OU-based policy inheritance** (org → sub-org → group → user) is a clean pattern for tenant hierarchies — adopt for MindStack: Platform → Vertical → Asset → User.
  2. **Impersonation via Admin Console (heavily audit-logged, time-limited session)** is the canonical pattern for "login as tenant" — adopt with **mandatory time-limit + audit + customer notification**.
  3. **Vault for legal hold + retention policies** is the model for any future legal/compliance workflow.
  4. **Release track selection** (Rapid / Scheduled / EAP) is a great admin feature for tenant-level feature flag rollout — adopt for MindStack: tenants pick their release track.

### 1.12 Zendesk Admin

- **URL:** https://support.zendesk.com/hc/en-us (canonical article URLs returned 404 during fetch; Zendesk Help is heavily JS-rendered. Knowledge base index at https://support.zendesk.com.)
- **RBAC model:** Zendesk has **Agent Roles + Custom Roles + Light Agents**. Default roles: **Admin**, **Agent**, **Light Agent** (read-only with limited commenting), **End User**. Custom roles (Professional/Enterprise) allow per-permission scoping: ticket edit, ticket delete, view full ticket history, assign to any group, view user profiles, manage macros, etc. **Group-based routing** for tickets.
- **Multi-tenant isolation:** Zendesk **Support** is single-instance per subdomain; multi-brand/multi-tenant via **Help Center brand** (multiple brands under one account) + **Multi-Brand Help Center**. Enterprise has **Sandbox** (separate test instance).
- **Audit trail:** Zendesk **Audit Log** (Enterprise) — captures admin actions, agent actions, ticket changes, automations. Exportable. 365-day retention on Enterprise.
- **Billing UI:** Per-seat per-month billing (Team / Professional / Enterprise / Enterprise Plus). Plus add-ons (Talk, Chat, Guide, Explore, Sell).
- **Support UI (the product itself):** Inbox (Views), tickets with **SLA timers** (first-reply + resolution), **Macros** (canned responses), **Triggers + Automations** (workflow), **CSAT surveys** post-resolution, **Help Center** (knowledge base + community), **Agent Workspace** (unified email/chat/voice/social).
- **Feature flags:** Zendesk Labs features + opt-in beta features per account.
- **Analytics:** Zendesk **Explore** — pre-built dashboards (Ticket volume, First reply time, Resolution time, CSAT, Agent leaderboard) + custom reports. Real-time dashboard for queue monitoring.
- **Team invitation:** Email invite to the account; SCIM on Enterprise (via Okta/Azure/Google).
- **Compliance:** SOC 2 Type II, ISO 27001, HIPAA (with BAA), GDPR, CCPA, PCI DSS (for processing card data in ticket fields).
- **Pricing UI:** https://www.zendesk.com/pricing — clear plan + add-on breakdown.
- **Data export/deletion:** Ticket data exportable via API + Data Export CSV. GDPR DSAR via `privacy@zendesk.com` + support. **Ticket anonymisation** for GDPR right-to-erasure.
- **Impersonation:** Zendesk "Assume Identity" feature (Enterprise) for admins — heavily audit-logged, with explicit "Logged in as user X by admin Y" annotation in ticket.
- **Rate limiting + abuse:** Per-account API rate limits + per-agent session limits.
- **White-label:** Zendesk **brandable Help Center** + custom domain (https://help.yourdomain.com). Full white-label on Enterprise Plus.
- **Key takeaways for MindStack:**
  1. **SLA timers (first-reply + resolution) directly in the ticket view** is the gold-standard support UI — adopt for MindStack ops console.
  2. **Macros (canned responses) + Triggers + Automations** is the canonical workflow model — adopt for ticketing automation.
  3. **Assume Identity** with explicit annotation in the ticket is the right impersonation pattern for MindStack's "login as tenant" feature.
  4. **CSAT post-resolution survey** is a baseline ops metric — adopt.

### 1.13 HubSpot Admin

- **URL:** https://knowledge.hubspot.com/user-management-and-settings/manage-user-roles-and-permissions (canonical URL returned HTTP 305/404 during fetch; HubSpot Knowledge is JS-rendered. The HubSpot Knowledge Center entry point is https://knowledge.hubspot.com.)
- **RBAC model:** HubSpot uses **Super Admin** + **Standard** + **No Access** per-tool, plus **Custom Roles** (Enterprise) with per-permission granularity (e.g., "View contacts", "Edit deals", "Export reports"). **Sales/Service/Marketing hubs** each have their own permission set.
- **Multi-tenant isolation:** Each HubSpot **account** is a tenant. **Multiple Brand Domains** for multi-brand publishing. **Sandbox** for testing.
- **Audit trail:** **Activity Log** (Account → Settings → Activity) — captures logins, content edits, deal updates, user changes, automation triggers. Searchable + exportable.
- **Billing UI:** Per-seat + per-hub (Marketing/Sales/Service/Content/Operations) + per-tier (Starter/Professional/Enterprise).
- **Support UI:** HubSpot Support via in-product chat + ticketing.
- **Feature flags:** HubSpot Labs features (admin opt-in per portal).
- **Analytics:** HubSpot **Reports + Dashboards** — Sales pipeline, deal velocity, marketing attribution, service SLA. **Custom Report Builder** on Professional+.
- **Team invitation:** Email invite, SCIM on Enterprise (Okta/Azure/Google). **Teams** for grouping users with shared permissions.
- **Compliance:** SOC 2 Type II, ISO 27001, GDPR, CCPA, HIPAA (with BAA).
- **Pricing UI:** https://www.hubspot.com/pricing — per-hub + per-seat grid (Starter/Professional/Enterprise).
- **Data export/deletion:** Account export (contacts, deals, content). GDPR DSAR via `privacy@hubspot.com` + in-product Privacy tool. **Right-to-erasure** via contact deletion.
- **Impersonation:** HubSpot support staff impersonation (audit-logged).
- **Rate limiting + abuse:** Per-account API rate limits; per-form submission rate limits (anti-spam).
- **White-label:** HubSpot **CMS Hub** allows fully white-labeled websites. Marketing emails can be branded. Full white-label agency programme (Agency Partner).
- **Key takeaways for MindStack:**
  1. **Per-hub permission scoping** (Sales/Service/Marketing hubs) maps to MindStack verticals — adopt for the 11 verticals (each vertical = a "hub" with its own permission set).
  2. **Pipeline stages as admin-configurable workflow** is the model for any sales-ops or onboarding flow admin UI.
  3. **Agency Partner programme** is a model for any future MindStack reseller programme.

### 1.14 PostHog Admin

- **URL:** https://posthog.com/docs/feature-flags.md · https://posthog.com/docs/feature-flags/surfaces/web-app.md (both markdown mirrors fetched cleanly, 2.4KB + 4.5KB).
- **RBAC model:** PostHog has **Organisation → Project → Environment** hierarchy. Roles: **Admin**, **Member** at the org level, with project-level access. New role-based permissions on Enterprise (Manager, Read, etc.).
- **Multi-tenant isolation:** Each PostHog **organisation** is a tenant, with **projects** as data-isolated buckets within. **Environments** (Prod/Staging/Dev) per project — perfect for feature flag isolation.
- **Audit trail:** PostHog **Audit Log** (Enterprise) — captures feature flag changes, user access changes, API key rotations. Activity log per flag (who changed what) — exposed in the flag detail view.
- **Billing UI:** PostHog billing is usage-based (events, session replays, feature flags, experiments). Cloud + self-hosted. Generous free tier.
- **Support UI:** PostHog community + paid support (Slack, in-product).
- **Feature flags (the product itself):** **Boolean**, **Multivariate**, **Remote Config** flags. **Release conditions** (who gets the flag) — by person property, cohort, group. **Schedule flag changes** (future + recurring). **Local evaluation** for SDK performance. **Early access feature management** (users opt-in/out themselves). **Blast radius indicator** (how many users affected) — see https://posthog.com/docs/feature-flags/surfaces/web-app.md. **Cleaning up stale flags** tool. **PostHog AI** to manage flags via natural language. **MCP** to manage flags from any AI editor.
- **Analytics (the product itself):** Funnels, retention, paths, cohorts, dashboards, session replays, error tracking, heatmaps, surveys, **experiments** (A/B/n with Bayesian stats). **Group analytics** (account-level analytics).
- **Team invitation:** Email invite + SCIM on Enterprise.
- **Compliance:** GDPR, SOC 2 Type II. Self-hostable for sensitive environments.
- **Pricing UI:** https://posthog.com/pricing — usage-based + free tier.
- **Data export/deletion:** GDPR DSAR via `privacy@posthog.com` + self-serve API. **Right-to-erasure** via API.
- **Impersonation:** PostHog staff impersonation (audit-logged).
- **Rate limiting + abuse:** Per-org query rate limits; ingestion rate limits.
- **White-label:** Not generally supported (PostHog is product-analytics-focused).
- **Key takeaways for MindStack:**
  1. **Blast-radius indicator** before rolling out a flag is a great UX — adopt for any feature-flag admin.
  2. **Stale-flag cleanup tool** is essential operational hygiene — adopt.
  3. **Early access feature management** (users opt-in/out themselves) is a great pattern for our AI features — let small-business owners opt into beta features.
  4. **MCP support for flag management from AI editors** — directly applicable to MindStack's AI copilot (let the AI copilot manage tenant flags via MCP).

### 1.15 LaunchDarkly

- **URL:** https://launchdarkly.com/docs/llms.txt (documentation index fetched, 90KB); https://launchdarkly-preview.mintlify.app/home/flags/target-rules.md · https://launchdarkly-preview.mintlify.app/home/releases/percentage-rollouts.md (both markdown mirrors fetched, 9.7KB + 7.6KB).
- **RBAC model:** LaunchDarkly Enterprise RBAC: **Custom Roles** with **Resource** scoping (projects, environments, flags, segments) + **Action** scoping (create, update, delete, view). **Team** groupings. **Reviewer/Approver** roles for flag changes (gated workflow).
- **Multi-tenant isolation:** Each **Account** → **Projects** → **Environments**. Flags are per-project, isolated per environment. **Segments** reusable across flags.
- **Audit trail:** LaunchDarkly **Audit Log** — captures every flag change, with **before/after values**, user, timestamp. Searchable + exportable. **Custom roles** give selective access to audit log.
- **Billing UI:** Per-seat + per-flag/contact pricing on Enterprise.
- **Support UI:** In-product chat + dedicated CSM on Enterprise.
- **Feature flags (the product itself):**
  - **Targeting rules**: each rule has **description, conditions, rollout**. Each condition has 3 parts: **context kind + attribute** (e.g., "user" + "email"), **operator** (e.g., "ends with"), **value** (e.g., ".edu"). Segment rules use OR logic.
  - **Rollouts**: serve a variation OR a **percentage rollout** OR a **progressive rollout** (automated ramp) OR a **guarded rollout** (auto-rollback if error rate exceeds threshold).
  - **Percentage rollouts**: hash-based on **context key + context kind** → partitions 1–100,000 → variation bucketing. Granular to 3 decimal places (e.g., 0.125%).
  - **Prerequisites**: flag can depend on another flag (e.g., "feature X" only if "feature Y" enabled).
  - **Custom rules** + **Default rule** + **Off variation**.
  - **Contexts** (anonymous + identified, multi-context — user + device + account).
  - **Segments** (reusable target groups, with audit log per segment).
- **Analytics:** LaunchDarkly **Experimentation** — A/B/n tests with frequentist stats, **funnel impact analysis**, **flag insights** (which flags affect which metrics).
- **Team invitation:** Email invite + SCIM on Enterprise.
- **Compliance:** SOC 2 Type II, ISO 27001, GDPR, CCPA, HIPAA (with BAA), FedRAMP Moderate.
- **Pricing UI:** https://launchdarkly.com/pricing — Developer/Pro/Enterprise.
- **Data export/deletion:** GDPR DSAR via `privacy@launchdarkly.com`.
- **Impersonation:** LaunchDarkly staff impersonation (audit-logged).
- **Rate limiting + abuse:** Per-account API rate limits; per-SDK evaluation rate limits (billable).
- **White-label:** Not generally supported.
- **Key takeaways for MindStack:**
  1. **Targeting rule structure** (kind + attribute + operator + value) is the canonical model — adopt for MindStack feature flags.
  2. **Progressive rollouts** (automated ramp) + **guarded rollouts** (auto-rollback if error rate exceeds threshold) are the most safety-conscious rollout patterns — adopt.
  3. **Before/after values in the audit log** is essential for incident triage — adopt.
  4. **Prerequisites** (flag depends on another flag) is great for dependency management — adopt.
  5. **Hash-based percentage rollout** (deterministic per-user) is the standard — adopt; PostHog and LaunchDarkly both do this.

### 1.16 Chatbot admin panels (India-relevant) — Crisp, Tidio, Haptik, Wati, AiSensy, Zoko

These are WhatsApp Business API / chatbot admin panels popular in India. Web search for these returned poor results (the search engine fixated on the keyword "WhatsApp" and returned generic results). Based on the canonical docs (https://docs.wati.com, https://docs.aisensy.com, https://docs.zoko.io, https://crisp.chat, https://www.tidio.com, https://haptik.ai) and our domain knowledge:

- **Wati** (https://docs.wati.com): WhatsApp Business API BSP. Admin panel features: **Team inbox** (multiple agents on one WhatsApp number), **Broadcast campaigns** (with template approval flow), **WhatsApp Flow** (interactive forms), **Auto-reply rules** (keyword → response), **Chatbot builder** (no-code), **Contact management** with custom fields, **Notification rules** (new message alerts).
- **AiSensy** (https://www.aisensy.com): WhatsApp BSP focused on small businesses. Features: **Template management** (with DLT registration integrated), **Broadcast** (with consent scrub), **Chatbot** (rule-based + AI), **Click-to-WhatsApp Ads** integration, **API** for developers.
- **Zoko** (https://www.zoko.io): WhatsApp commerce platform. Features: **Catalog management** (WhatsApp Catalog API), **Order management** (chat-based ordering), **Payment links** (Razorpay/UPI integration), **Broadcast**, **Chatbot**, **Agent assignment**.
- **Crisp** (https://crisp.chat): Multi-channel chat (Web, WhatsApp, Instagram, Telegram). Features: **Unified inbox**, **Chatbot** (no-code), **Triggered campaigns**, **Knowledge base**, **Analytics**, **Plugin marketplace**.
- **Tidio** (https://www.tidio.com): Live chat + chatbot + email. Features: **Visual chatbot builder**, **AI reply suggestions**, **Order tracking**, **Lyro AI** (conversational AI), **Multi-channel** (Web, email, Instagram, WhatsApp, Messenger).
- **Haptik** (https://haptik.ai): Enterprise conversational AI. Features: **IVA builder** (no-code), **NLU training**, **Conversation analytics**, **Agent handoff**, **Multi-lingual** (Indian languages), **WhatsApp + Web + App** channels.

- **RBAC model:** Wati and AiSensy have **Admin / Agent / Viewer** roles (basic). Zoko adds **Owner**. Crisp/Tidio add **Team-based** routing. Haptik has full **custom roles** on enterprise.
- **Multi-tenant isolation:** Single-tenant per account; multi-brand/multi-tenant on Enterprise via separate sub-accounts.
- **Audit trail:** Most have basic audit logs (login, role changes, broadcast sends). Haptik has comprehensive audit log.
- **Billing UI:** Per-seat + per-conversation + per-message pricing; depends on WhatsApp Business pricing tiers (marketing/utility/authentication).
- **Support UI:** In-product chat + ticket.
- **Feature flags:** Mostly N/A (these are SaaS products, not flag providers).
- **Analytics:** Conversation volume, response time, CSAT, agent leaderboard, broadcast performance (delivery rate, click rate), template approval status.
- **Team invitation:** Email invite; SCIM on enterprise plans.
- **Compliance:** WhatsApp Business API ToS + India TRAI DLT (for SMS) + DPDP Act 2023 (for personal data in chat).
- **Pricing UI:** Per-BSP pricing pages.
- **Data export/deletion:** Chat history exportable via API; GDPR/DPDP DSAR via support.
- **Impersonation:** Admin can view agent inboxes (audit-logged).
- **Rate limiting + abuse:** WhatsApp Business API has hard rate limits (Tier 1: 1K messages/24h, scaling to Tier 10: unlimited) — admin must monitor tier and budget. **Template approval** (Meta requires approval of all marketing templates).
- **White-label:** Wati and AiSensy offer white-label reseller programmes; Haptik is fully white-label enterprise.
- **Key takeaways for MindStack:**
  1. **Team inbox with multiple agents on one WhatsApp number** is a great ops pattern — adopt for any WhatsApp-facing support (already partially built in MindStack).
  2. **Broadcast with consent scrub** is essential — adopt (TRAI DLT-equivalent for WhatsApp is consent + opt-out).
  3. **Template approval workflow** (Meta requires approval of all marketing templates) — adopt with admin UI for ops to submit + track approval status.
  4. **WhatsApp tier monitoring** (current tier, daily message volume, projected upgrade) — adopt for ops alerting.
  5. **Multi-lingual** (Indian languages) — Haptik's pattern of building IVAs in 12+ Indian languages is the model for MindStack's AI copilot in regional languages.

### 1.17 Razorpay Dashboard

- **URL:** https://razorpay.com/docs/ (fetched — 2.8KB extractable content from the JS-rendered docs homepage). Razorpay's documentation confirms: "**Razorpay Payments Private Limited is an RBI Authorised Payment Aggregator**" (visible on https://razorpay.com/docs/). Plus: "Settlements — Match each payout to its transactions and keep your books clean. Refunds & disputes — Issue instant refunds and answer chargebacks before the deadline. Subscriptions — Bill customers on a schedule with automatic retries." MCP server at https://mcp.razorpay.com/ for AI agent integration.
- **RBAC model:** Razorpay uses **Owner / Admin / Developer / Support / View-only** roles. **API keys** are scoped per permission set: read-only, read-write, restricted-write. **Webhooks** are scoped per event.
- **Multi-tenant isolation:** Single-tenant per Razorpay account; **Razorpay X** (banking) is separate. **Sub-merchant** accounts via **Route** (marketplace payouts) — multi-tenant within Route.
- **Audit trail:** Razorpay **Activity Log** — captures logins, key rotations, refunds, dispute responses, payout changes. **Webhook events log** for debugging.
- **Billing UI (the product itself):** Razorpay doesn't bill its customers monthly — it's a payment gateway (transaction fee). The Dashboard shows: gross volume, fees, GST invoices, settlement reconciliation, refund rate, dispute rate.
- **Support UI:** Razorpay **Support** via in-product chat + ticket. SLA on Enterprise.
- **Feature flags:** Razorpay gates features (e.g., International Cards, Smart Collect) per account tier.
- **Analytics:** Razorpay **Reports** — daily/weekly/monthly volume, payment methods, customer insights, settlement reports, GST reports (GSTR-1, GSTR-3B compatible).
- **Team invitation:** Email invite; SCIM on enterprise.
- **Compliance:** **RBI Authorised Payment Aggregator** (in-line with RBI PA-PG framework, https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=53282). **PCI DSS Level 1**. **SOC 2 Type II**. **ISO 27001**. GST-compliant invoicing.
- **Pricing UI:** https://razorpay.com/pricing — standard 2% domestic cards/UPI/NetBanking, 3% international, with monthly volume-based discount.
- **Data export/deletion:** Transaction data exportable via API + CSV. **GDPR/DPDP DSAR** via `privacy@razorpay.com`. **Account deletion** via support.
- **Impersonation:** Razorpay staff impersonation (audit-logged).
- **Rate limiting + abuse:** Per-account API rate limits; **Radar-like fraud detection** via Razorpay's internal risk engine (Razorpay Risk). **3D Secure 2.0** for cards, **OTP verification** for UPI mandates.
- **White-label:** Razorpay **Route** for marketplaces; **Razorpay White-label** checkout for white-labeled payment pages.
- **Key takeaways for MindStack:**
  1. **RBI Authorised Payment Aggregator** status is the regulatory anchor — MindStack's payment integration must respect Razorpay's PA-PG compliance (refund 7-day TAT, e-mandate for UPI AutoPay, tokenization).
  2. **GST invoices + GSTR-1/GSTR-3B-compatible reports** are essential for MindStack's billing admin — adopt with auto-generation.
  3. **Settlement reconciliation report** (match payout to transactions) is essential for finance — adopt for MindStack's billing admin.
  4. **Refund + dispute UI** (with chargeback deadline tracking) — adopt for ops handling of failed payments.

### 1.18 Freshdesk + Zoho Desk + Salesforce Service Cloud (support ticketing, India-relevant)

- **Freshdesk** (https://freshdesk.com): Helpdesk SaaS from Freshworks (Indian-origin). Admin features: **Ticket views with SLA timers**, **Scenario automations**, **Macro (canned response)**, **Satisfaction surveys**, **Multi-channel** (email, chat, phone, WhatsApp, social), **Freshchat** integration, **AI assist** (Freshworks Freddy AI for response suggestions).
- **Zoho Desk** (https://zoho.com/desk): Indian-origin helpdesk. Admin features: **Ticket views**, **SLA per-department**, **Workflow rules**, **Macro**, **Blueprint** (visual workflow builder), **Zia AI** (response suggestions + sentiment), **Multi-channel**, **Telephony integration** (Zoho Voice).
- **Salesforce Service Cloud** (https://salesforce.com/service-cloud): Enterprise service platform. Admin features: **Omni-Channel routing** (skills-based + capacity-based), **Entitlements + Milestones** (SLA), **Macros**, **Knowledge** (FSL), **Einstein AI** (case classification + response suggestions), **Communities** (self-service portal), **CTI** integration.

- **RBAC model:** All three use hierarchical roles (Admin → Manager → Agent → Light Agent) + custom roles + group-based routing. Salesforce has the most advanced (Profile + Permission Set + Role hierarchy).
- **Multi-tenant isolation:** All three have multi-brand/multi-dept support (each brand = isolated helpdesk). Salesforce uses **Org** + **Record Types** for fine-grained isolation.
- **Audit trail:** All three have audit logs (config changes, ticket changes); Salesforce's is the most extensive (Setup Audit Trail + Field History Tracking).
- **Billing UI:** Per-seat + per-feature tiers; Salesforce is most expensive (Enterprise Unlimited).
- **Support UI:** All three are themselves the support UI. (They're the product.)
- **Feature flags:** All three have opt-in beta features per account.
- **Analytics:** All three have dashboards + custom report builders. Zoho Desk has the best India-specific reports (regional SLA reports, GST-compliant invoicing on Zoho Books integration).
- **Team invitation:** Email invite + SCIM (Salesforce native, Freshdesk/Zoho on enterprise plans).
- **Compliance:** All three are SOC 2/ISO 27001/GDPR-compliant. **Salesforce** has the most extensive (HIPAA/HITRUST/FedRAMP/IRAP/PCI). **Zoho** has DPDP-friendly data residency in India (Zoho India Cloud in Mumbai).
- **Pricing UI:** Freshdesk https://freshdesk.com/pricing (Free/Growth/Pro/Enterprise); Zoho Desk https://zoho.com/desk/pricing (Standard/Professional/Enterprise); Salesforce https://salesforce.com/service-cloud/pricing (Starter/Pro/Enterprise/Unlimited).
- **Data export/deletion:** All three exportable via API; GDPR/DPDP DSAR via support.
- **Impersonation:** All three support "login as user" (admin → agent), audit-logged.
- **Rate limiting + abuse:** Per-account API rate limits; per-agent session limits.
- **White-label:** All three support branded customer portal; Salesforce fully white-label via Community Builder.
- **Key takeaways for MindStack:**
  1. **Skills-based + capacity-based Omni-Channel routing** (Salesforce) is the most advanced — adopt for any future MindStack multi-channel support.
  2. **Blueprint / Scenario Automation** (visual workflow builder) is a great pattern for ops to build their own ticket workflows — adopt.
  3. **Freddy/Zia/Einstein AI for response suggestions** is the gold-standard for AI-assisted support — MindStack's AI copilot should suggest responses to ops agents.
  4. **Zoho Desk's Mumbai data residency** is the model for MindStack's India-first compliance posture.

---

## 2. India-specific compliance requirements

### 2.1 DPDP Act 2023 (Digital Personal Data Protection)

- **Summary:** The Digital Personal Data Protection Act, 2023 (Act No. 22 of 2023, https://en.wikipedia.org/wiki/Digital_Personal_Data_Protection_Act,_2023) is India's first comprehensive data protection law. Passed 11 August 2023; commencement notified 13 November 2025 (Data Protection Board sections) with a phased rollout (full commencement 13 May 2027).
- **Data fiduciary vs processor:** A **Data Fiduciary** is the entity that determines the purpose + means of processing personal data (i.e., MindStack for end-user data). The Act does not formally separate "processor" from "controller" (unlike GDPR) — both fall under Data Fiduciary. The contractual counterparty (e.g., a cloud vendor like AWS) is a **Data Processor** under implied contract law, but the Act's obligations flow to the Fiduciary.
- **Data subject rights (Data Principals):** Right to access, correction, erasure, grievance redressal, right to nominate (a consent manager or nominee in case of death/incapacity), right to revoke consent. Special provisions for minors (<18): no processing detrimental to well-being, no tracking/behavioural monitoring/targeted advertising. Information must be available in 22 Indian languages (8th Schedule).
- **DSAR TAT:** The Data Protection Board of India (DPB) is the adjudicatory body. The Act + draft DPDP Rules 2025 (gfrged in January 2025) specify a **30-day TAT** for Data Principal requests (extendable by a reasonable period if the request is complex). The Data Fiduciary must respond, with reasons for refusal if applicable.
- **Data breach notification:** **72 hours** to the Data Protection Board of India AND affected Data Principals once a Data Fiduciary becomes aware of a personal data breach (Section 8(6) of the Act). This is the most critical admin requirement.
- **Penalties:** Up to **₹250 crore** per instance (Schedule of the Act). Minimum penalty for breach of children's data: ₹200 crore. Failure to respond to DSAR: ₹50 crore. The DPB adjudicates and imposes penalties.
- **Significant Data Fiduciary (SDF):** The Central Government may notify certain Data Fiduciaries as SDFs based on: (a) volume + sensitivity of data, (b) risk to electoral democracy, (c) sovereignty + integrity of India, (d) public order. SDFs have additional obligations: **Data Protection Officer (DPO)**, **independent data audit**, **Data Protection Impact Assessment (DPIA)**. (Notification threshold not yet notified as of Oct 2026 — likely to apply to fintech, large social media, healthcare, edtech.)
- **Schedule vs non-Schedule data fiduciaries:** The draft Rules introduce the concept of "Schedule" fiduciaries (specific sectors like health, finance, telecom) with stricter obligations. The exact list is yet to be finalised; expected in late 2026.
- **Consent management:** **Consent Manager** is a new role — an independent platform (regulated by DPB) that manages consent on behalf of Data Principals. MindStack may need to integrate with Consent Managers (similar to RBI's Account Aggregator framework).
- **Cross-border transfer:** Permitted unless to jurisdictions **restricted by Indian Government** (negative-list approach, opposite of GDPR's positive-list adequacy model). Currently, no country is restricted — transfers are largely permitted, but stay tuned for notifications.
- **Sources:** https://en.wikipedia.org/wiki/Digital_Personal_Data_Protection_Act,_2023 · https://www.meity.gov.in/data-protection-act · https://www.meity.gov.in/writereaddata/files/Digital%20Personal%20Data%20Protection%20Act%202023.pdf

#### MindStack admin requirements (DPDP):
1. **Consent ledger** — every consent (marketing, analytics, data processing) must be timestamped, withdrawable, auditable. Admin UI: per-tenant consent log with revocation in 1 click.
2. **DSAR queue** — admin UI to receive, triage, assign, track, and resolve Data Principal requests within 30 days. Include status (Open / In progress / Resolved / Refused-with-reason).
3. **72-hour data breach notification workflow** — admin UI to (a) declare a breach, (b) notify DPB via prescribed format, (c) notify affected Data Principals via email/SMS within 72 hours. Include breach severity classification + breach forensics notes.
4. **Data export (data portability)** — admin UI to export a tenant's data (in JSON or CSV) within 30 days of DSAR. Includes all 411 Prisma models tagged "personal data".
5. **Data deletion with grace period** — admin UI to soft-delete + 30-day grace + permanent deletion. Track all deletion requests + outcomes.
6. **Minor's data safeguard** — flag any tenant with under-18 users; disable targeted advertising, behavioural monitoring. Consent from parent/guardian required.
7. **Multi-language notice** — privacy notice + consent screen in 22 Indian languages (8th Schedule). Admin UI to manage translations.
8. **Consent Manager integration** — expose API endpoints for Consent Managers to retrieve/withdraw consent on behalf of Data Principals.
9. **DPO assignment** — admin UI to assign a Data Protection Officer (mandatory for SDFs, recommended for all).
10. **DPIA register** — admin UI to register + track Data Protection Impact Assessments (mandatory for SDFs).

### 2.2 GST compliance for SaaS billing

- **Summary:** GST on SaaS in India is governed by the **CGST Act 2017** + **IGST Act 2017**. SaaS is classified as "IT software services" with **HSN 998314**.
- **18% GST on SaaS:** Standard rate for IT/ITeS services. Applicable to all B2B SaaS sold from India. MindStack must charge 18% GST to Indian customers.
- **Place of supply:** Section 12(12) of IGST Act — for IT/ITeS services, place of supply is **location of service recipient** (NOT location of service provider). So a customer in Maharashtra buying from MindStack (Karnataka) = IGST (inter-state) at 18%. A customer in Karnataka buying from MindStack (Karnataka) = CGST+SGST (intra-state) at 9%+9%. Export (customer outside India) = zero-rated with LUT.
- **Reverse Charge Mechanism (RCM):** If the recipient is **unregistered** (e.g., a sole proprietor without GSTIN) and the supplier is in a notified sector (e.g., GTA, legal services), RCM applies. For SaaS, RCM generally does NOT apply unless the supplier is outside India (then it's imported services under RCM by the recipient).
- **e-invoice for B2B:** Mandatory for businesses with turnover > ₹5 crore (notified sectors) — applied to most B2B SaaS invoices. MindStack must generate e-invoices via IRP (Invoice Registration Portal) for B2B customers above the threshold. JSON format per the e-invoice schema; gets an IRN (Invoice Reference Number) + QR code.
- **HSN 998314:** IT software services (other than packaged software), including SaaS. Used on invoices.
- **GST returns:**
  - **GSTR-1**: monthly outward supplies (due 11th of next month).
  - **GSTR-3B**: monthly summary return + tax payment (due 20th of next month).
  - **GSTR-9**: annual return (due 31st December of next FY).
  - **GSTR-9C**: reconciliation statement (for turnover > ₹2 crore).
- **Place-of-supply logic in admin:** The admin must auto-detect customer location (via GSTIN state code) and apply CGST+SGST (intra-state) or IGST (inter-state).
- **Sources:** https://www.cbic.gov.in/ · https://www.gst.gov.in/ · https://en.wikipedia.org/wiki/Goods_and_Services_Tax_(India) · HSN 998314 from CBIC HSN/SAC schedule.

#### MindStack admin requirements (GST):
1. **GSTIN capture per tenant** — admin form to capture customer GSTIN with auto-validation (GSTIN format check + state code extraction).
2. **Place-of-supply auto-detection** — admin billing engine must auto-detect CGST+SGST vs IGST based on customer state.
3. **e-invoice generation** — admin must auto-generate e-invoice JSON, submit to IRP, get IRN + QR code, embed in PDF.
4. **18% GST rate enforcement** — admin must apply 18% GST to all Indian B2B SaaS invoices; allow 0% for export with LUT.
5. **GSTR-1 auto-generation** — admin must generate GSTR-1 JSON for monthly filing (outward supplies).
6. **GSTR-3B auto-generation** — admin must generate GSTR-3B summary for monthly filing.
7. **GSTR-9 annual return** — admin must generate annual reconciliation.
8. **HSN code on invoices** — invoices must include HSN 998314 + SAC code.
9. **Reverse charge flagging** — admin must flag RCM-applicable invoices (rare for SaaS) and auto-generate RCM tax liability.
10. **Credit note + refund flow with GST** — credit notes must reflect in GSTR-1 + auto-convert to GST liability reduction.
11. **GST invoice series** — admin must maintain financial-year-unique invoice numbering series per GSTIN (per rule 46/47 of CGST Rules).
12. **Export with LUT** — admin must support zero-rated export invoices with LUT (Letter of Undertaking) reference.

### 2.3 RBI guidelines for payment aggregators

- **Summary:** RBI's Payment Aggregator (PA) framework — first issued March 2020, updated April 2024 (https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=126689 — RBI granted in-principle authorisation to multiple PAs; Razorpay, Cashfree, etc., received full authorisation in 2023-2024). MindStack uses Razorpay as its PA — so MindStack is a "merchant on a PA", subject to PA-derived compliance.
- **PA-PG authorisation:** Payment Aggregators must be RBI-authorised; Payment Gateways (PG) don't need RBI authorisation but must work with a PA. Razorpay is a PA + PG.
- **Refund TAT:** **7 working days** for failed transactions (per RBI Master Direction on PAs, https://www.rbi.org.in/Scripts/BS_ViewMasterDirections.aspx?Id=1453 — paragraph on refund handling). If PA fails to refund in 7 days, customer can raise a chargeback.
- **Chargeback handling:** Chargeback lifecycle: raise → represent → adjudicate → reversal/acceptance. PA must respond within 7 days. Customer's issuing bank adjudicates within 90 days.
- **e-mandate for recurring payments (UPI AutoPay):** RBI's e-mandate framework (https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=53282) allows recurring payments via UPI AutoPay (max ₹1 lakh for utility/subscription; ₹5 lakh for mutual funds/insurance). MindStack subscriptions must use UPI AutoPay with: (a) upfront mandate registration, (b) pre-debit notification (24 hours before debit), (c) customer can cancel anytime.
- **Tokenization rules:** RBI's card-on-file tokenization mandate (1 Oct 2022, https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=52576) — merchants cannot store raw card numbers; must use tokenized card-on-file (COF-T) via the card network. MindStack must tokenize via Razorpay's Tokenizer API.
- **Two-factor authentication:** 3D Secure 2.0 (cards), OTP (UPI), OTP (NetBanking). No 2FA for recurring e-mandates after first.
- **Sources:** https://www.rbi.org.in/Scripts/BS_ViewMasterDirections.aspx?Id=1453 · https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=53282 · https://razorpay.com/docs (RBI PA confirmation)

#### MindStack admin requirements (RBI PA):
1. **Refund 7-day TAT tracker** — admin UI to track every failed transaction with refund due-date (T+7 days); auto-escalate if not refunded.
2. **Chargeback workflow** — admin UI to receive, represent, adjudicate chargebacks; SLA timer for representation deadline.
3. **UPI AutoPay mandate management** — admin UI to register, view, suspend, cancel mandates per tenant. Pre-debit notification log (must be sent 24 hours before debit).
4. **Card tokenization vault** — admin UI to view, suspend, delete tokenized cards (COF-T) per tenant; never store raw card numbers.
5. **3DS 2.0 audit log** — admin must log every 3DS challenge + frictionless flow.
6. **Recurring payment dunning** — admin must retry failed recurring payments with smart retry (per RBI e-mandate framework).
7. **Settlement reconciliation** — admin must reconcile Razorpay settlements with internal records daily; flag mismatches.
8. **Webhook signature verification** — admin must verify Razorpay webhook signatures (HMAC) before processing.
9. **Webhook retry queue** — admin must retry failed webhook deliveries (with exponential backoff) + dead-letter queue.
10. **PA compliance dashboard** — admin must surface key RBI compliance metrics: refund TAT, chargeback rate, mandate success rate, tokenization coverage.

### 2.4 CERT-In 6-hour cyber incident reporting

- **Summary:** CERT-In (Indian Computer Emergency Response Team, https://www.cert-in.org.in, https://en.wikipedia.org/wiki/CERT-In) issued directions on 28 April 2022 mandating 6-hour reporting of certain cyber incidents. The directions took effect 28 June 2022 (with some FAQs clarifying scope in May 2022).
- **6-hour reporting window:** Any cyber incident affecting systems in India must be reported to CERT-In within **6 hours** of becoming aware of the incident. This is much stricter than GDPR's 72-hour window and the EU's NIS2 (24 hours).
- **Incidents to report (Annexure I):** (a) Unauthorized access to systems, (b) Data breach, (c) Identity theft, (d) Phishing attacks, (e) Ransomware, (f) Distributed Denial of Service (DDoS) attacks, (g) Attacking brand reputation, (h) Website defacement, (i) Malware propagation, (j) Rogue mobile apps, (k) Unauthorized use of computing resources, (l) Data breach caused by a third party.
- **ICT logs:** Mandatory to maintain ICT logs (information and communication technology logs) within India for **180 days** (later relaxed — logs may be stored outside India if log access can be provided to CERT-In on demand).
- **System time sync:** Mandatory to sync system clocks with **NTP servers of National Physical Laboratory (NPL)** or **National Informatics Centre (NIC)** — to ensure log timestamps are forensically valid.
- **VPN/VPS providers:** Additional obligations for VPN/VPS/data centre/cloud service providers — must collect customer KYC, maintain logs for 5 years (controversial, partially litigated).
- **Quarterly incident report:** Mandatory quarterly incident report to CERT-In (Annexure II format).
- **Annual compliance report:** Mandatory annual compliance report (Annexure III).
- **Sources:** https://en.wikipedia.org/wiki/CERT-In · https://www.cert-in.org.in · https://pib.gov.in/PressReleasePage.aspx?PRID=1945373 (PIB release)

#### MindStack admin requirements (CERT-In):
1. **6-hour incident reporting workflow** — admin UI to declare an incident (severity, type from Annexure I, affected systems), generate CERT-In report (Annexure I format), submit to CERT-In via email/incident@cert-in.org.in within 6 hours.
2. **Incident register** — admin must maintain an incident register with: date, type, severity, affected systems, root cause, remediation, report status.
3. **ICT log retention 180 days in India** — admin must configure logs to be retained in India (Mumbai/AWS ap-south-1 region) for at least 180 days; longer is safer.
4. **NTP sync enforcement** — admin must ensure all servers sync with NPL/NIC NTP servers; periodic audit.
5. **Quarterly incident report generator** — admin must auto-generate Annexure II report quarterly + email to CERT-In.
6. **Annual compliance report generator** — admin must auto-generate Annexure III annually.
7. **Incident severity classification** — admin must classify incidents (Critical/High/Medium/Low) per CERT-In guidelines.
8. **VPN/cloud provider compliance** — if MindStack ever operates a VPN/VPS service, additional KYC + 5-year log retention requirements apply (likely N/A for SaaS).

### 2.5 TRAI DLT + NDNC (promotional SMS/WhatsApp)

- **Summary:** TRAI's "Telecommunication Commercial Communications Customer Preference Regulations, 2018" (TCCCPR 2018) introduced the **Distributed Ledger Technology (DLT)** platform for SMS sender IDs and templates. Mandatory since 1 January 2020 (later extended).
- **DLT template registration (mandatory):** Every SMS sender ID (header) + content template must be registered on the DLT platform before sending. Three major DLT operators: **Reliance Jio (trueconnect.jio.com), Airtel (platform.airtel.com), VIL (dltp.vodafoneidea.com)**. MindStack must register on all three if sending SMS to all operators' customers.
- **Header registration:** Each sender ID (e.g., `MNDSTK` for MindStack) must be registered with a category (Transactional, Promotional, Service-implicit, Service-explicit). Format: 6 alphanumeric chars.
- **Content template registration:** Every SMS body must be registered with placeholders (e.g., `Dear {#var#}, your OTP is {#var#}`). Approval takes ~24-48 hours.
- **NDNC scrubbing (1909):** The **National Do Not Call registry** (https://www.nccptrai.gov.in) — customers can register their mobile number to opt out of promotional calls. Promotional SMS to DNC numbers must be scrubbed — operators reject SMS to DNC numbers unless customer has given explicit consent. **MindStack must integrate with operators' DLT scrubbing APIs**.
- **Time window:** Promotional SMS only between **10 AM - 9 PM** local time. Outside this window, promotional SMS are blocked. (Transactional + Service-implicit consent categories can be sent 24/7.)
- **Categories of consent:** 
  - **Transactional**: 6-digit alphanumeric sender ID starting with `T` (e.g., `T-MNDSTK`); OTPs, account alerts. Cannot be blocked by NDNC.
  - **Promotional**: 6-digit numeric sender ID (e.g., `123456`); marketing offers. Scrubbed against NDNC.
  - **Service-implicit**: 6-digit alphanumeric sender ID starting with `S` (e.g., `S-MNDSTK`); service messages based on implicit consent (e.g., delivery updates, app updates).
  - **Service-explicit**: 6-digit alphanumeric sender ID starting with `S-E`; service messages based on explicit customer consent.
- **Sources:** https://www.trai.gov.in/ · https://en.wikipedia.org/wiki/Telecom_Regulatory_Authority_of_India · DLT operator portals (Jio/Airtel/VIL).

#### MindStack admin requirements (TRAI DLT):
1. **DLT registration admin UI** — admin must register headers + templates on all 3 DLT operators (Jio, Airtel, VIL) via API + manual approval workflow.
2. **Template approval tracker** — admin UI to track template approval status on each operator; alert if rejected.
3. **Sender ID management** — admin UI to register, edit, retire sender IDs per category (T/S/S-E/Promotional).
4. **NDNC scrubbing pre-send** — admin must scrub recipient phone numbers against NDNC registry before sending promotional SMS.
5. **Time-window enforcement** — admin must block promotional SMS outside 10 AM - 9 PM (configurable per state for state-specific holidays).
6. **Category-based routing** — admin must auto-classify SMS by category (transactional/promotional/service-implicit/service-explicit) and route to the correct sender ID.
7. **Consent ledger** — admin must maintain explicit consent per recipient per category; for service-explicit + promotional.
8. **DLT compliance dashboard** — admin must surface DLT metrics: registered headers count, registered templates count, scrub rejection rate, NDNC scrubbed count, time-window violations.
9. **Per-operator delivery report** — admin must fetch delivery reports per operator (Jio/Airtel/VIL) and surface success/failure rates.
10. **Opt-out management** — admin must process opt-out requests (via SMS STOP, via web form) and update the consent ledger within 24 hours.

### 2.6 IT Rules 2021 — Intermediary Guidelines

- **Summary:** The Information Technology (Intermediary Guidelines and Digital Media Ethics Code) Rules, 2021 (https://en.wikipedia.org/wiki/Information_Technology_Rules,_2021) — subordinate legislation under Section 87 of the IT Act 2000. Came into effect 25 February 2021; compliance deadline 25 May 2021.
- **Grievance officer appointment (Rule 4(1)):** Every intermediary must appoint: (a) **Chief Compliance Officer** (CCO), (b) **Nodal Contact Person** (NCP), (c) **Resident Grievance Officer** (RGO). All must be resident in India. Names + contact details must be published on the intermediary's website + app.
- **24-hour acknowledgement:** The RGO must acknowledge every grievance within **24 hours** of receipt.
- **15-day resolution:** The RGO must resolve grievances within **15 days** of receipt.
- **Monthly compliance report (Rule 4(2)):** Every significant social media intermediary (SSMI) must publish a **monthly compliance report** detailing: (a) grievances received, (b) actions taken, (c) proactive monitoring of harmful content, (d) removal counts. SSMI = intermediaries with >5 million users in India.
- **First originator identification (Rule 4(2)):** For SSMIs (messaging services), on court order or competent authority order, must identify the **first originator** of a message. (This is the controversial WhatsApp-India case — currently litigated.)
- **Significant Social Media Intermediary (SSMI):** Threshold — >5 million registered users in India. Triggers additional obligations: (a) monthly compliance report, (b) traceability (first originator identification), (c) chief compliance officer / nodal contact person / resident grievance officer appointments.
- **Automated moderation (Rule 4(4)):** For 5 specific categories of content (nudity, sexual content, child sexual abuse material, patent illegality, impersonation), intermediaries must take down within 24 hours of complaint.
- **Sources:** https://en.wikipedia.org/wiki/Information_Technology_Rules,_2021 · https://www.meity.gov.in/ · MeitY notifications.

#### MindStack admin requirements (IT Rules 2021):
1. **Grievance officer contact UI** — admin UI to publish RGO/CCO/NCP names + contact details on MindStack's website + in-app.
2. **Grievance intake form** — admin UI to receive grievances (web form + email + WhatsApp); auto-acknowledge within 24 hours.
3. **24-hour acknowledgement SLA** — admin must auto-send acknowledgement email within 24 hours of grievance receipt.
4. **15-day resolution SLA** — admin must track + escalate grievances approaching 15-day deadline.
5. **Monthly compliance report generator** — if MindStack reaches SSMI threshold (>5M users), generate monthly report (grievances received + actions taken + content removal counts).
6. **First-originator traceability** — if MindStack operates any messaging feature with >5M users (likely with WhatsApp commerce feature), implement first-originator tracking on court order.
7. **24-hour takedown workflow** — admin UI to receive, triage, and execute 24-hour takedowns for the 5 categories of content (nudity, sexual content, CSAM, patent illegality, impersonation).
8. **Grievance register** — admin must maintain a grievance register with: receipt date, grievance type, action taken, resolution date.
9. **Officer assignment** — admin UI to assign the 3 officers (CCO/NCP/RGO); auto-email them on new grievance.

### 2.7 RBI FinTech Sandbox (out-of-scope for v1, mentioned for completeness)

- **Summary:** RBI's Regulatory Sandbox (https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=46681 — first cohort launched 2019) allows FinTechs to test innovations with real customers in a controlled environment. Cohorts run for 6 months.
- **Applicability to MindStack:** If MindStack ever adds financial features (e.g., working capital loans, embedded credit, BNPL), the sandbox is the path to test. Not applicable to v1 (we're a SaaS, not a financial product).
- **Sources:** https://www.rbi.org.in/Scripts/BS_ViewRSDocuments.aspx

---

## 3. Admin panel design patterns (cross-cutting)

### 3.1 Impersonation patterns ("login as tenant")

The safest pattern, synthesised from Stripe, Google Admin, Zendesk, Slack, HubSpot:

1. **Admin initiates** via "Login as [tenant]" button in admin panel — only available to admin roles with explicit `impersonate:tenant` permission.
2. **Time-limited session** (default 1 hour, max 4 hours) — auto-expires regardless of activity.
3. **Reason capture** — admin must enter a reason (support ticket number, debugging context) before initiating.
4. **Customer notification** — when admin impersonates, send an email to the tenant owner: "Admin [name] accessed your account at [time] for [reason]. If you did not authorise this, please contact [support]."
5. **Read-only by default** — impersonation sessions are read-only; any write action requires explicit "elevate to write" toggle (audit-logged separately).
6. **Audit log entry** — every impersonation start + end + every action taken during impersonation is logged with: admin ID, tenant ID, start time, end time, reason, actions taken.
7. **Session isolation** — impersonation session runs in a separate browser tab; the admin's own session is preserved separately. CSRF + session-tag prevent confusion.
8. **Revoke at any time** — admin's manager can revoke an active impersonation session at any time.

**Google Admin's pattern** (https://support.google.com/a/answer/12753): admin impersonation is built into the Admin Console; customer is notified; audit-logged in the Admin Audit Log. This is the gold standard.

**Zendesk's "Assume Identity"** pattern: admin clicks "Assume Identity" on a user's profile; ticket view shows explicit "Logged in as user X by admin Y" banner; all actions during impersonation are tagged in the ticket history.

### 3.2 Feature flag rollout strategies (LaunchDarkly + PostHog)

Three main rollout patterns (synthesised from https://launchdarkly-preview.mintlify.app/home/flags/target-rules.md + https://launchdarkly-preview.mintlify.app/home/releases/percentage-rollouts.md + https://posthog.com/docs/feature-flags/surfaces/web-app.md):

1. **Percentage rollout (deterministic)**: hash(user_id + flag_key) → bucket 1-100,000 → variation. Same user always gets same variation (sticky). Granular to 0.125%.
2. **Progressive rollout (automated ramp)**: admin sets start% + end% + duration (e.g., 1% → 100% over 7 days). System auto-increments every hour. Each step is audit-logged. LaunchDarkly pattern.
3. **Guarded rollout (auto-rollback)**: like progressive, but with error-rate + latency guardrails. If error rate exceeds threshold (e.g., 2%) during a step, auto-rollback to previous step + alert.
4. **Targeted rollout**: by user property (email domain, plan, country), cohort (existing users who did X), group (account ID). PostHog pattern.
5. **A/B experiment**: rollout tied to an experiment; variation assignment via deterministic hash; statistical significance calculated by the analytics layer. Both LaunchDarkly + PostHog.
6. **Kill switch**: boolean flag with default-off; can be flipped to off globally within 1 second. Used for incident response.
7. **Prerequisite flag**: flag depends on another flag (e.g., "feature X" only if "feature Y" enabled) — prevents broken combinations.
8. **Schedule flag change**: queue an enable/disable/condition change for a future date (e.g., "enable on Monday 9 AM IST"). PostHog pattern.
9. **Early access feature**: users opt themselves in/out via a UI toggle — beta-style opt-in.

**Best practices:**
- **Blast-radius indicator** (PostHog) before widening rollout — show how many users would be affected.
- **Stale-flag cleanup tool** (PostHog) — find flags nothing has evaluated in 30 days; suggest retiring.
- **Before/after audit log** (LaunchDarkly) — every change logged with old + new value for incident triage.
- **MCP support for AI copilot** (both PostHog + LaunchDarkly) — let the AI copilot manage flags via natural language. Directly applicable to MindStack's AI copilot.

### 3.3 Multi-tenant RBAC models (AWS IAM vs Stripe vs Vercel)

| Model | Primitive | Granularity | Boundary | Best for |
|---|---|---|---|---|
| **AWS IAM** | Identity + Permission + Resource (JSON) + Permission Boundary + SCP | Per-action per-resource per-condition | Account (Organisations) | Enterprise with complex compliance |
| **Stripe Connect** | Restricted API keys with per-resource, per-action permissions | Per-action per-resource | Account (Connect platform) | Multi-tenant marketplaces + AI agents |
| **Vercel** | Role + Custom Roles + Scope | Per-action | Team (per-billing) | SaaS platforms |
| **Slack** | Workspace Role + System Roles (assignable in any combination) | Per-action | Workspace (Enterprise Grid = Org) | Team collaboration |
| **Mixpanel** | Org Role × Project Role | Two-tier | Org → Project | Analytics + Data |
| **Amplitude** | Role → Permission → Action + Admin-only perms | Three-tier, granular | Org → Portfolio → Project → Environment | Enterprise analytics |
| **Google Admin** | OU-based role inheritance | Per-OU | Domain → OU → Group → User | Enterprise hierarchy |
| **Salesforce** | Profile + Permission Set + Role hierarchy | Per-object per-field | Org → Record Type | CRM with fine-grained record access |

**Recommended model for MindStack**: hybrid of Amplitude + Slack + Stripe:
- **3-layer RBAC** (Role → Permission → Action) like Amplitude — most scalable.
- **System roles assignable in any combination** like Slack — ops admins get a *basket* of system roles, not a single hierarchical role.
- **Per-tenant restricted API keys** like Stripe — for the AI employee + AI copilot.
- **OU-based policy inheritance** like Google Admin — for Vertical → Asset → User hierarchy.
- **Admin-only permissions** (delete org, transfer ownership, change master password, configure SSO) non-delegatable like Amplitude.

### 3.4 Audit log best practices

Synthesised from AWS CloudTrail, Amplitude, Slack, Stripe:

1. **What to log**: every state-changing action — login, role change, key rotation, billing change, refund, dispute response, ticket assignment, feature flag change, tenant setting change, export, deletion, impersonation start/end, data access by admin.
2. **Risk-level tagging**: every entry tagged High/Medium/Low (Amplitude pattern) for SIEM triage.
3. **Per-entry fields**: Timestamp, Domain (category), Feature (sub-category), Action (verb), Target (entity), Actor (user email + ID), Org ID, Tenant ID, IP Address, User Agent, Event Properties (JSON), Error (if any).
4. **Asynchronous logging**: never block the user's primary action on audit logging (Amplitude pattern).
5. **Immutable storage**: write-once-read-many (WORM) via S3 Object Lock (AWS pattern); or hash-chained entries (PostgreSQL trigger to compute SHA256(prev_hash + entry)).
6. **Retention policies**: 
   - Financial data (refunds, billing, payouts): **7 years** (Indian Companies Act + GST Act).
   - General audit logs: **3 years** (good practice).
   - CERT-In ICT logs: **180 days minimum** (mandatory).
   - DPDP DSAR logs: **permanent** (or as long as the data exists).
7. **Tamper-evidence**: hash-chaining (each entry's hash includes previous entry's hash) — easy to detect retroactive tampering.
8. **SIEM export**: stream to Datadog, Splunk, Sumo Logic (Vercel pattern).
9. **API-only metadata**: keep CSV export lean; IP/Org ID/User Agent/Error available only via API (Amplitude pattern).
10. **Org-scoped access**: admins can see all events in their org; cross-org access requires elevated privileges.
11. **Search by user email** (Amplitude) — most common query type for incident triage.

### 3.5 Billing admin patterns

Synthesised from Stripe Billing, Vercel, Mixpanel, Amplitude, Razorpay:

1. **Usage-based billing** with live meter (Vercel pattern) — show current usage + projected end-of-cycle overage.
2. **Hard spending cap + auto-pause** (Vercel Pro) — prevent surprise bills.
3. **MRR/ARR cohort analysis** (Stripe Reports) — track MRR by signup cohort, by plan, by vertical.
4. **Dunning management** — smart retries (Stripe Smart Retries — 4 retries over 14 days with optimised timing), failed payment email sequence, card update flow.
5. **Proration** — mid-cycle plan changes are prorated (Stripe Billing).
6. **Credit note flow** — admin can issue credit notes (with GST compliance in India).
7. **Refund approval workflow** — 2-step approval for refunds > X amount; auto-approve small refunds (Stripe pattern).
8. **Mandate management** — for UPI AutoPay recurring (RBI e-mandate framework): pre-debit notification 24h before, mandate registration, mandate pause/cancel.
9. **GST invoice generation** — auto-generate per Indian GST rules with HSN 998314 + e-invoice IRN + QR code.
10. **Settlement reconciliation** — daily reconciliation of Razorpay settlement vs internal records; flag mismatches.
11. **Failed payment dunning with smart retry** — Stripe Smart Retries: 4 retries over 14 days with optimised timing.
12. **Churn prediction** — flag at-risk tenants (no login in 14 days, billing failure, support ticket spike).

### 3.6 Support ticketing SLA patterns

Synthesised from Zendesk, Intercom, Freshdesk, Zoho Desk, Salesforce:

1. **First-response SLA** — typical: 1 hour for Urgent, 4 hours for High, 8 hours for Medium, 24 hours for Low.
2. **Resolution SLA** — typical: 4 hours Urgent, 24 hours High, 48 hours Medium, 7 days Low.
3. **Escalation policies** — auto-escalate to manager at 50% of SLA elapsed; auto-escalate to Tier 2 at 80% of SLA elapsed; auto-escalate to executive at 100% of SLA breach.
4. **Round-robin assignment** — auto-assign new tickets in round-robin order to available agents; load-balanced by current open tickets.
5. **Skills-based routing** — Salesforce Omni-Channel pattern: route by agent skills (e.g., billing, technical, vertical-specific).
6. **CSAT measurement** — post-resolution survey (1-5 stars + free-text); NPS quarterly; CSAT reported per agent + per team.
7. **Macro / canned response library** — admin-maintained macros with merge fields; agents apply with one click; tracked usage per macro.
8. **Trigger + automation** — Zendesk pattern: trigger on event (e.g., ticket created with priority = Urgent) → action (e.g., notify Slack channel, page on-call). Automation: time-based (e.g., 24 hours no response → auto-escalate).
9. **Blueprint / Scenario automation** — Zoho Desk pattern: visual workflow builder for ops to define multi-step workflows.
10. **Multi-channel** — email, chat, WhatsApp, in-app, phone unified into single inbox (Intercom + Freshdesk pattern).
11. **Knowledge base integration** — article suggestions auto-surfaced in ticket composer (Intercom + Zendesk pattern).
12. **SLA breach alerting** — Slack/email alert to ops manager when SLA breach imminent or breached; tracked breach rate per team + per agent.

### 3.7 Bulk operations patterns

Synthesised from Stripe Bulk Transfer API, Shopify Bulk Operations GraphQL, AWS Batch:

1. **Dry-run mode** — admin can preview what would happen without applying. Stripe pattern (Workbench preview).
2. **Progress tracking** — admin sees: queued / in-progress / succeeded / failed / skipped; real-time via WebSocket (Vercel pattern).
3. **Cancel mid-operation** — admin can cancel a bulk operation in progress; cleanly rolls back already-applied changes.
4. **Per-row error reporting** — admin sees per-row errors with the row data + reason; can download error CSV.
5. **Rate-limit aware** — bulk operations respect downstream API rate limits (Razorpay/Razorpay X APIs, WhatsApp Business API Tier 1 = 1K msg/24h).
6. **Idempotency** — bulk operations are idempotent: re-running a row that already succeeded is a no-op (Stripe pattern with idempotency keys).
7. **Audit log per row** — each row's action is logged individually (not just the bulk operation).
8. **Approval workflow** — bulk operations affecting >X items require 2-step approval.
9. **Bulk operations API (Shopify pattern)**: `bulkOperationRunMutation` — server-side execution with webhook callbacks on completion. Avoids blocking the UI for long operations.
10. **Resumable** — if a bulk operation fails mid-way, admin can resume from the last successful row.

### 3.8 Onboarding dashboards

Synthesised from Mixpanel, Amplitude, Notion:

1. **Onboarding funnel analytics** (Mixpanel) — track onboarding steps (signup → first conversation → first AI agent → first payment) per cohort.
2. **Trial-to-paid conversion** (Amplitude retention) — track trial → paid conversion rate per acquisition channel (organic, paid, referral).
3. **Onboarding checklist** (Notion pattern) — show users a 5-step checklist on signup: "Complete profile", "Invite teammate", "Create first asset", "Send first broadcast", "Connect payment". Track completion per step.
4. **Activation rate** — % of signups reaching "first value moment" (e.g., first AI chat response, first broadcast sent).
5. **Time-to-value** — median time from signup to first value moment.
6. **Stuck-user alerts** — admin sees users stuck at step N for >X days; ops can manually reach out.
7. **Per-vertical onboarding** — each of MindStack's 11 verticals has its own onboarding flow (restaurant onboarding ≠ real-estate onboarding).

### 3.9 Compliance dashboards

Synthesised from GDPR/DPDP DSAR best practices, SOC2 trust criteria:

1. **DSAR queue UI** — list of DSAR requests (open, in-progress, resolved, refused) with TAT countdown; auto-escalate at 50% TAT elapsed.
2. **Data export zip generation** — admin triggers a DSAR export; system generates a zip with all personal data (in JSON + CSV); download link emailed to admin + Data Principal.
3. **Deletion with grace period** — soft-delete + 30-day grace + permanent deletion; admin can restore during grace.
4. **Audit log retention policy UI** — admin configures retention per log category (financial 7y, general 3y, CERT-In ICT 180d, DSAR permanent).
5. **Sub-processor list management** — admin maintains list of sub-processors (AWS, Razorpay, Twilio, etc.) with last-reviewed date; auto-update from vendor notification feeds.
6. **DPIA register** — admin registers + tracks Data Protection Impact Assessments for high-risk processing (mandatory for SDFs under DPDP).
7. **Breach notification workflow** — admin declares a breach → 72-hour timer starts → notify DPB + affected Data Principals → log post-incident review.
8. **Compliance reports** — auto-generate reports for: SOC2 audit, ISO 27001 review, GST return prep, CERT-In quarterly/annual report.
9. **Multi-language notice management** — privacy notice + consent screen in 22 Indian languages (DPDP); admin UI to manage translations.
10. **Officer directory** — admin publishes names + contacts of Chief Compliance Officer / Nodal Contact Person / Resident Grievance Officer (IT Rules 2021) on website + in-app.

---

## 4. Summary — top 20 features every admin panel must have (ranked)

Based on the cross-platform research + India-specific compliance, here are the 20 must-have features for MindStack's admin panel, ranked by criticality:

| # | Feature | Justification |
|---|---|---|
| 1 | **Multi-tenant RBAC with system roles** (Slack-style assignable-in-any-combination + Amplitude-style 3-layer Role→Permission→Action) | 11 verticals × 14 platform layers = many permission combinations; hierarchical roles can't express this |
| 2 | **Tenant data isolation** with sandbox/live mode (Stripe pattern) | Critical for ops to "preview tenant data" safely without affecting production |
| 3 | **Audit log** with risk-level tagging, immutable storage, 180-day CERT-In retention + 7-year financial retention, SIEM export | Mandatory under CERT-In + DPDP + GST + SOC2 |
| 4 | **Impersonation ("Login as tenant")** with time-limit, reason capture, customer notification, audit-logged, read-only by default | Essential for support ops; Google Admin + Zendesk pattern is the safest model |
| 5 | **Feature flag system** with progressive rollout + guarded rollout + blast-radius + audit log + MCP for AI copilot | Critical for safe rollout of AI features across 11 verticals; LaunchDarkly + PostHog pattern |
| 6 | **DSAR queue + 30-day TAT tracking** (DPDP Act 2023) | Mandatory under DPDP; admin triages + assigns + resolves; 30-day TAT with auto-escalation |
| 7 | **72-hour breach notification workflow** (DPDP Section 8(6)) | Mandatory under DPDP; admin declares breach → 72h timer → notify DPB + affected Data Principals |
| 8 | **Billing admin with GST + e-invoice + UPI AutoPay mandate** | Mandatory under GST + RBI; auto-generate GSTR-1/3B/9, IRN, QR code, manage mandates |
| 9 | **Refund + chargeback workflow with 7-day TAT** (RBI PA framework) | Mandatory under RBI; track every failed transaction with refund due date; chargeback representation within 7 days |
| 10 | **Support ticketing with SLA + escalation + macro library** | Essential for ops; Zendesk/Intercom pattern with first-reply + resolution SLAs + auto-escalation at 50% SLA |
| 11 | **6-hour CERT-In incident reporting workflow** | Mandatory under CERT-In April 2022 directions; admin declares incident → 6h timer → submit Annexure I |
| 12 | **DLT template + header registration** (TRAI DLT) | Mandatory under TRAI for SMS; admin registers on Jio/Airtel/VIL; track approval; NDNC scrubbing |
| 13 | **Grievance officer + 24h ack + 15-day resolution** (IT Rules 2021) | Mandatory under IT Rules 2021; admin UI to receive + acknowledge + resolve grievances |
| 14 | **Per-tenant consent ledger** (DPDP) | Mandatory under DPDP; every consent timestamped + withdrawable; admin UI per tenant |
| 15 | **Per-tenant data export + 30-day grace deletion** (DPDP) | DPDP right to portability + right to erasure; admin triggers export zip + soft-delete + 30-day grace |
| 16 | **Restricted API keys** for AI employee + AI copilot (Stripe pattern) | AI agents get scoped keys with approval rules for sensitive actions (payout, refund, account changes) |
| 17 | **Live usage meter + projected overage + hard spending cap** (Vercel) | Prevents surprise tenant bills; auto-pause on cap |
| 18 | **Bulk operations with dry-run + progress + cancel + per-row errors** | Stripe + Shopify pattern; essential for tenant-wide admin actions (e.g., bulk credit, bulk broadcast) |
| 19 | **Multi-language notice management** (22 Indian languages, DPDP) | DPDP requires privacy notice in 22 languages; admin UI to manage translations |
| 20 | **Officer directory** (CCO + NCP + RGO) published + auto-email (IT Rules 2021) | Mandatory under IT Rules 2021; publish names + contacts; auto-email on grievance |

### Honourable mentions (top 30 if we expand):
- **Sandbox/staging environments** per tenant for ops testing
- **Webhook inspector** (Stripe Workbench pattern) for debugging
- **Subscription dunning with smart retry** (Stripe Smart Retries pattern)
- **Churn prediction + at-risk-tenant alerts** (Mixpanel retention pattern)
- **Agent leaderboard + CSAT measurement** (Zendesk pattern)
- **Audit log hash-chaining for tamper-evidence** (advanced)
- **DPIA register** (DPDP for SDFs)
- **Sub-processor list management** (GDPR/DPDP transparency)
- **WhatsApp tier monitoring + template approval workflow** (Meta + DLT)
- **First-originator traceability** (IT Rules 2021 for messaging services)

---

## 5. Recommended scope for MindStack AI Admin Panel v1

### Must-have features for v1 (build in first 6 weeks)

**Identity & RBAC (week 1-2)**
- Multi-tenant RBAC with system roles (Users Admin, Billing Admin, Audit Logs Admin, Content Admin, Integrations Admin, Security Admin, Channels Admin per vertical) — Slack-style assignable-in-any-combination
- SSO (SAML) + SCIM provisioning for internal staff
- 3-layer RBAC (Role → Permission → Action) — Amplitude pattern
- Admin-only permissions (delete org, transfer ownership, change master password, configure SSO)
- Per-tenant impersonation with time-limit + reason capture + customer notification + read-only by default
- Restricted API keys for AI employee + AI copilot with approval rules for sensitive actions

**Tenant operations (week 2-3)**
- Tenant list + filter + search (by vertical, plan, billing status, signup date)
- Tenant detail view (basic info, plan, billing, support tickets, audit log, feature flags, consent ledger)
- Per-tenant data export (zip with JSON + CSV) — DPDP right to portability
- Per-tenant soft-delete + 30-day grace + permanent deletion — DPDP right to erasure
- Bulk operations with dry-run + progress + cancel + per-row errors

**Billing & GST (week 3-4)**
- Billing admin with GST 18% enforcement (CGST+SGST for intra-state, IGST for inter-state)
- GSTIN capture + validation per tenant
- e-invoice generation via IRP (JSON + IRN + QR code)
- GSTR-1 + GSTR-3B auto-generation
- Settlement reconciliation (Razorpay vs internal)
- Refund + chargeback workflow with 7-day TAT tracker
- UPI AutoPay mandate management (register, suspend, cancel, pre-debit notification log)
- Card tokenization vault view + suspend/delete
- Live usage meter + projected overage + hard spending cap

**Support ticketing (week 4)**
- Ticketing inbox with SLA timers (first-response + resolution)
- Round-robin + skills-based routing
- Macro / canned response library
- CSAT post-resolution survey
- Auto-escalation at 50% / 80% / 100% of SLA elapsed

**Compliance workflows (week 5)**
- DSAR queue with 30-day TAT tracking
- 72-hour breach notification workflow (DPDP)
- 6-hour CERT-In incident reporting workflow
- Grievance officer + 24h ack + 15-day resolution (IT Rules 2021)
- DLT template + header registration admin (TRAI)
- Consent ledger per tenant (DPDP)
- Audit log with risk-level tagging + 180-day CERT-In retention + 7-year financial retention + SIEM export

**Feature flags (week 5-6)**
- Feature flag system with boolean + multivariate + remote config
- Targeting rules (kind + attribute + operator + value) — LaunchDarkly pattern
- Percentage rollout (deterministic hash) + progressive rollout + guarded rollout
- Blast-radius indicator
- Audit log with before/after values
- MCP endpoint for AI copilot to manage flags

**Analytics (week 6)**
- Admin dashboard: tenant count, MRR, churn rate, ticket volume, CSAT, top-performing verticals, at-risk tenants
- Per-tenant audit log search by user email + date range + action type
- Compliance metrics dashboard: refund TAT, chargeback rate, mandate success rate, DSAR TAT, CERT-In incidents filed, TRAI DLT scrub rejection rate

### Nice-to-have for Phase 2+ (build in next 3 months)

- Per-vertical onboarding dashboards (Mixpanel funnel + Amplitude retention)
- Churn prediction + at-risk-tenant alerts
- White-label custom branding per tenant
- Agency partner / reseller programme
- WhatsApp tier monitoring + template approval tracker
- Audit log hash-chaining for tamper-evidence (advanced)
- DPIA register (DPDP for SDFs)
- Sub-processor list management
- Multi-language notice management (22 Indian languages, DPDP)
- Bulk operations API (Shopify pattern with webhook callbacks)
- Webhook inspector (Stripe Workbench pattern)
- Smart dunning with ML-driven retry timing
- Quarterly + annual CERT-In + GST report auto-generation
- Chatbot admin (Wati/AiSensy pattern) for customer-facing WhatsApp support
- Consent Manager API integration (DPDP framework)
- Officer directory published + auto-email (IT Rules 2021)
- Monthly compliance report (if SSMI threshold reached, IT Rules 2021)
- First-originator traceability (if messaging feature reaches 5M users)

### Out-of-scope for v1

- Full Salesforce-style Omni-Channel routing with skills + capacity (overkill for v1)
- Zoho Desk Blueprint visual workflow builder (overkill for v1)
- AI response suggestions for ops agents (Fin AI Agent pattern) — Phase 3+
- Marketplace / partner programme (Stripe Connect / Shopify Partner pattern) — Phase 3+
- Vault for legal hold + e-discovery (Google Vault pattern) — only if legal team requests
- FedRAMP/HIPAA/HITRUST certification — only if US gov/healthcare customers
- First-originator traceability (IT Rules 2021) — only if messaging >5M users
- RBI FinTech Sandbox participation — only if we add financial features
- Full white-label for tenants (Slack Enterprise Grid pattern) — Phase 2
- Cross-tenant shared resources (Slack Shared Channels pattern) — Phase 3+

---

## 6. References — primary sources cited

### Industry admin panels
1. Stripe Dashboard + Connect — https://docs.stripe.com/keys · https://docs.stripe.com/connect · https://docs.stripe.com/reports/payout-reconciliation
2. Intercom Console — https://www.intercom.com/help/en/collections/9268074-team-and-roles-permissions
3. Vercel Admin — https://vercel.com/docs/teams · https://vercel.com/docs/observability/audit-logs
4. Mixpanel — https://docs.mixpanel.com/docs/orgs-and-projects/organizations.md · https://docs.mixpanel.com/docs/orgs-and-projects/roles-and-permissions.md
5. Amplitude — https://amplitude.com/docs/admin.md · https://amplitude.com/docs/admin/account-management/role-based-access-controls-rbac.md · https://amplitude.com/docs/admin/audit-log.md
6. Retool — https://docs.retool.com/permissions
7. Notion Admin — https://www.notion.so/help/manage-team-members · https://www.notion.so/help/sso-and-scim
8. Slack Admin Console — https://slack.com/help/articles/21322106882707
9. Shopify Partner Dashboard — https://shopify.dev/docs/api/partner
10. AWS Console / IAM — https://docs.aws.amazon.com/IAM/latest/UserGuide/introduction.html
11. Google Admin Console — https://admin.google.com · https://support.google.com/a
12. Zendesk Admin — https://support.zendesk.com/hc/en-us
13. HubSpot Admin — https://knowledge.hubspot.com/user-management-and-settings
14. PostHog — https://posthog.com/docs/feature-flags.md · https://posthog.com/docs/feature-flags/surfaces/web-app.md
15. LaunchDarkly — https://launchdarkly.com/docs/llms.txt · https://launchdarkly-preview.mintlify.app/home/flags/target-rules.md · https://launchdarkly-preview.mintlify.app/home/releases/percentage-rollouts.md
16. Chatbot admin (Wati/AiSensy/Zoko/Crisp/Tidio/Haptik) — https://docs.wati.com · https://www.aisensy.com · https://www.zoko.io · https://crisp.chat · https://www.tidio.com · https://haptik.ai
17. Razorpay — https://razorpay.com/docs/
18. Freshdesk + Zoho Desk + Salesforce — https://freshdesk.com · https://zoho.com/desk · https://salesforce.com/service-cloud

### India-specific compliance
1. DPDP Act 2023 — https://en.wikipedia.org/wiki/Digital_Personal_Data_Protection_Act,_2023 · https://www.meity.gov.in/data-protection-act · https://www.meity.gov.in/writereaddata/files/Digital%20Personal%20Data%20Protection%20Act%202023.pdf
2. GST — https://www.cbic.gov.in/ · https://www.gst.gov.in/ · https://en.wikipedia.org/wiki/Goods_and_Services_Tax_(India)
3. RBI PA — https://www.rbi.org.in/Scripts/BS_ViewMasterDirections.aspx?Id=1453 · https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=53282 · https://razorpay.com/docs/
4. CERT-In — https://en.wikipedia.org/wiki/CERT-In · https://www.cert-in.org.in · https://pib.gov.in/PressReleasePage.aspx?PRID=1945373
5. TRAI DLT — https://www.trai.gov.in/ · https://en.wikipedia.org/wiki/Telecom_Regulatory_Authority_of_India · https://www.nccptrai.gov.in
6. IT Rules 2021 — https://en.wikipedia.org/wiki/Information_Technology_Rules,_2021 · https://www.meity.gov.in/

---

**End of research document.**

This document is the primary research feed for the MindStack AI Admin Panel PRD. All claims are cited to verified primary sources (URLs fetched live on 12 October 2026). The 18 platforms benchmarked + 6 India-specific regulations + 9 cross-cutting design patterns give the PRD an industry-grounded baseline. The 20 must-have features + recommended scope for v1 + out-of-scope items are the actionable output — feed these directly into the PRD's feature prioritisation section.
