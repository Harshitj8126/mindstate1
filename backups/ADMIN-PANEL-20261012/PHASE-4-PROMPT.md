# ADMIN-PANEL — PHASE 4 — ANALYTICS + INTEGRATIONS + REPORTS + INCIDENTS + WHITE-LABEL — IMPLEMENTATION PROMPT

> **Self-contained implementation prompt for Phase 4 of the MindStack AI Admin Panel.**
> **Phase 4 completes the admin console: analytics dashboards + integration management + reports + incident management + white-label reseller + internal KB.**
> **Estimated LOC: ~6,000. Estimated effort: 5-7 weeks.**
> **Phase 4 MUST start AFTER Phase 3 completes — it depends on the full admin foundation.**
> **After Phase 4, the existing 3,289-line `admin-tab.tsx` is DEPRECATED — all its features have migrated to the new admin console.**

---

## MISSION

Implement Phase 4 of the MindStack AI Admin Panel PRD (`/home/z/my-project/backups/ADMIN-PANEL-20261012/PRD-v1.md` §5 Phase 4). Build: analytics dashboards (platform + per-vertical + per-plan + funnel + retention + AI cost + error monitoring + real-time + custom report builder), integration management (list + rotate key + test webhook + per-tenant status + delivery log + POS connectors), reports (scheduled + on-demand + custom report builder + delivery + regulatory reports), incident management (create + acknowledge + resolve + post-mortem + 6-hour CERT-In timer + on-call + Slack integration), white-label admin branding (resellers + revenue share + custom domain + branding applied), and internal KB (articles + search + categories + version history + link to tickets + canned responses).

After Phase 4, the admin console is COMPLETE. The existing `admin-tab.tsx` (3,289 lines, owner-only) is deprecated.

---

## CONTEXT — Files to read FIRST (mandatory)

1. **`/home/z/my-project/worklog.md`** — read the last 200 lines, especially `ADMIN-PANEL-PHASE3-IMPL-20261012`. Understand:
   - The 4 Phase 3 lib files (`ai-employee-admin-service.ts`, `copilot-tool-admin-service.ts`, `asset-promo-admin-service.ts`, `feature-flag-service.ts`)
   - The 24 Phase 3 API routes + 5 UI pages
   - The 5 Phase 3 test files (all passing)
   - The AI governance pattern (Stripe "agent-tagged restricted keys")

2. **`/home/z/my-project/backups/ADMIN-PANEL-20261012/PRD-v1.md`** — read:
   - §3.12 Analytics + Monitoring (10 features + acceptance criteria)
   - §3.13 Integration Management (4 features + acceptance criteria)
   - §3.16 Notifications + Alerts (6 features + acceptance criteria)
   - §3.17 White-Label Admin Branding (4 features + acceptance criteria)
   - §3.19 Knowledge Base (Internal) (4 features + acceptance criteria)
   - §3.20 Reports + Exports (6 features + acceptance criteria)
   - §4.2 API routes (Phase 4 routes: Analytics 6, Integrations 5, Reports 3, Incidents 3, White-label 3, KB 3)
   - §4.3 Lib files (Phase 4 lib files: analytics-service, integration-service, report-service, incident-service, reseller-service, kb-service)
   - §4.4 UI — admin route group (Phase 4 pages: analytics suite, integrations, reports, incidents, white-label, KB, settings)

3. **`/home/z/my-project/backups/ADMIN-PANEL-20261012/INVENTORY.md`** — read:
   - §6 Integrations inventory (Razorpay, WhatsApp, Instagram, Firebase, Google Maps, Porter, ONDC, IRP, ABHA, POS)
   - §7 Notifications + Automation inventory

4. **`/home/z/my-project/backups/ADMIN-PANEL-20261012/RESEARCH.md`** — read:
   - §1.3 Vercel Admin (deployment + team management + audit log + rollback)
   - §1.4 Mixpanel + §1.5 Amplitude (analytics dashboards)
   - §1.10 AWS Console (CloudWatch, Config, Health Dashboard)
   - §1.18 Freshdesk + Zoho Desk (incident management)
   - §2.4 CERT-In 6-hour incident reporting
   - §3.7 Bulk operations (Stripe, Shopify, AWS Batch)
   - §3.8 Onboarding dashboards
   - §3.9 Compliance dashboards

5. **`/home/z/my-project/src/lib/admin/`** — all Phase 1/2/3 lib files (the foundation).

6. **`/home/z/my-project/prisma/schema.prisma`** — verify models: `ScheduledReport`, `Incident`, `IntegrationHealth`, `Reseller`, `ResellerTenant`, `KnowledgeArticle`, `CannedResponse`, `SystemAlert`, `AdminNotification`, `BulkOperation` (all created in Phase 1).

---

## PHASE 4 — STEP-BY-STEP IMPLEMENTATION

### Step 4.1 — Create 6 lib files under `src/lib/admin/`

#### 4.1.1 — `src/lib/admin/analytics-service.ts` (~450 LOC)

Exports:
- `platformWide(filters: { range: "24h"|"7d"|"30d"|"90d"|custom, fromDate?, toDate? }): Promise<{ mrr, arr, churnRate, trialToPaidConversion, activeTenants, queryVolume, aiCost, errorRate }>` — platform-wide metrics. Reuse Phase 1 dashboard logic but with deeper drill-downs.
- `perVertical(filters: { range, vertical? }): Promise<{ rows: [{ vertical, queryVolume, mrr, churn, aiCost, tenantCount }] }>` — per-vertical.
- `perPlan(filters: { range, planTier? }): Promise<{ rows: [{ planTier, tenantCount, mrr, conversionRate, churnRate }] }>` — per-plan.
- `funnel(filters: { range, vertical? }): Promise<{ steps: [{ step, count, conversionRate, avgTime }] }>` — signup → profile complete → first chatbot → first WhatsApp → first AI Employee → first paid promotion. Per step: count, conversion %, avg time. Use `Tenant` + `Subscription` + `Channel` + `AiEmployeeRoleConfig` + `AssetPromotion` timestamps.
- `retention(filters: { cohortMonth, vertical?, planTier? }): Promise<{ d1, d7, d30 }>` — retention cohorts. D1 = tenant active 1 day after signup. D7 = active 7 days after. D30 = active 30 days after. "Active" = at least 1 API call that day (from `AnalyticsEvent`).
- `aiCost(filters: { range, groupBy: "tenant"|"role"|"tool" }): Promise<{ rows: [{ groupKey, costInr }] }>` — AI cost breakdown. From `AiActionLog` (need `llmCostInr` + `whatsappCostInr` + `razorpayCostInr` fields — add if not present) + `CoachAiPaper.llmCostInr` + `CopilotTenantBudget`.
- `errorMonitoring(filters: { range, route? }): Promise<{ rate5xx, rate4xx, topErrorEndpoints: [{ route, count, rate, lastError }], trends: [{ date, rate }] }>` — error monitoring. From `AnalyticsEvent` where `eventType` starts with "error_" or a new `ErrorEvent` model (for v1, use `AnalyticsEvent`).
- `realtimeActiveUsers(): Promise<{ concurrentTenants, concurrentAdmins }>` — concurrent tenants (query volume last 5 min from `AnalyticsEvent`) + concurrent admins (active admin sessions).
- `customReportBuilder(params: { metrics: string[], dimensions: string[], filters: any, range }): Promise<{ rows, columns }>` — custom report. `metrics` = [mrr, queryVolume, aiCost, errorRate, etc.]. `dimensions` = [vertical, plan, tenant, date]. `filters` = { vertical?, planTier?, tenantId?, fromDate?, toDate? }. Returns rows + columns for CSV/JSON export.
- `exportReport(data: { rows, columns }, format: "csv"|"json"|"pdf"): Promise<{ downloadUrl }>` — export. CSV via `json2csv` (or manual). JSON via `JSON.stringify`. PDF via `pdfkit` (or a simple HTML-to-PDF).
- `getDashboardData(filters: { range, dashboard: "platform"|"support"|"billing"|"onboarding"|"compliance"|"engineering"|"ai_employees"|"copilot_tools"|"asset_promos"|"feature_flags" }): Promise<any>` — role-aware dashboard data. Returns only the metrics the admin's role can see (per RBAC matrix).

#### 4.1.2 — `src/lib/admin/integration-service.ts` (~300 LOC)

Exports:
- `listIntegrations(): Promise<{ rows: [{ name, status, lastCheck, lastIncident, uptime24h, uptime7d, envVarsConfigured, webhookUrl, tenantsConnectedCount }] }>` — list 11 integrations. Status from `IntegrationHealth`. Env vars configured = check process.env for required keys. Webhook URL = display. Tenants connected = count from `TenantPaymentConfig` (Razorpay) + `Channel` (WhatsApp/Instagram) + `PosConnection` (POS).
- `getIntegrationDetail(name: string): Promise<{ status, webhookUrl, apiKeyMasked, secretMasked, perTenantStatus, webhookDeliveryLog }>`:
  - `status` — from `IntegrationHealth`.
  - `webhookUrl` — display.
  - `apiKeyMasked` — `sk_live_***123` (first 4 + last 3 chars, masked middle).
  - `perTenantStatus` — list of tenants with this integration connected. For Razorpay: `TenantPaymentConfig` rows. For WhatsApp/Instagram: `Channel` rows. For POS: `PosConnection` rows.
  - `webhookDeliveryLog` — last 100 webhooks. From `IntegrationAuditLog` or a new `WebhookDelivery` model (or `AnalyticsEvent` with `eventType = "webhook_delivery"`). Per webhook: receivedAt, event type, payload (JSON), status (200/4xx/5xx), response time, retry count.
- `rotateApiKey(adminCtx, name: string): Promise<{ newKeyMasked, retireOldKeyAt }>` — generate new key, update env var (or `SystemSetting`), test, retire old key after 7 days (schedule a cron). Audit log. Engineering only.
- `testWebhook(adminCtx, name: string): Promise<{ success, responseTime, responseStatus }>` — send a test event. Verify delivery. Audit log. Engineering only.
- `disableIntegration(adminCtx, name: string): Promise<{ affectedTenantsCount }>` — set `IntegrationHealth.status = "down"`. All API routes for this integration return 503 for all tenants. Audit log. Super_admin only.
- `enableIntegration(adminCtx, name: string): Promise<void>` — set `IntegrationHealth.status = "up"`. Audit log. Super_admin only.
- `healthCheck(): Promise<void>` — cron job (every 5 min). For each integration, send a test request (or check the last webhook received time). Update `IntegrationHealth.uptime24h` + `uptime7d`. If status changes, create `SystemAlert`.
- `getPosConnectorManagement(filters: { connector: "tally"|"vyapar"|"petpooja"|"marg"|"smartpriya", tenantId? }): Promise<{ rows: [{ tenantId, connectedAt, lastSync, errorCount, syncFrequency }] }>` — POS connectors.
- `triggerPosSync(adminCtx, tenantId: string): Promise<{ success, syncLog }>` — trigger sync now. Audit log.

#### 4.1.3 — `src/lib/admin/report-service.ts` (~300 LOC)

Exports:
- `listScheduledReports(filters: { isActive? }, pagination): Promise<{ rows, total }>` — list `ScheduledReport` rows.
- `getScheduledReportDetail(id): Promise<{ report, last10Runs }>` — detail + last 10 runs (startedAt, completedAt, status, fileUrl, recipients delivered).
- `createScheduledReport(adminCtx, params: { name, description, schedule, recipients, format, reportType, filters? }): Promise<ScheduledReport>` — create. Audit log.
- `updateScheduledReport(adminCtx, id, patch): Promise<void>` — edit. Audit log.
- `deleteScheduledReport(adminCtx, id): Promise<void>` — delete. Audit log.
- `runScheduledReport(id): Promise<{ fileUrl }>` — run a scheduled report. Generate the report (call `analytics-service.customReportBuilder` or a pre-defined report type). Upload to S3. Update `ScheduledReport.lastRunAt` + `nextRunAt` (compute next run from cron). Deliver to recipients (email + Slack + Google Sheets).
- `generateOnDemandReport(adminCtx, params: { reportType, filters, format }): Promise<{ downloadUrl }>` — generate on demand. For large reports (> 10K rows), async + email the download link. For small reports, synchronous + return URL.
- `deliverReport(reportId, recipients): Promise<void>` — deliver via email (Mailgun/SendGrid) + Slack (webhook) + Google Sheets (API).
- `regulatoryReports(type: "gst"|"dpdp"|"cert_in"|"rbi"|"trai", period): Promise<{ fileUrl }>` — regulatory reports. Reuse `compliance-service` from Phase 2.
- `scheduleCron(): Promise<void>` — cron job (every minute). Find `ScheduledReport` where `nextRunAt < now` + `isActive = true`. Run each. Update `nextRunAt`.

#### 4.1.4 — `src/lib/admin/incident-service.ts` (~250 LOC)

Exports:
- `listIncidents(filters: { status?, severity?, fromDate?, toDate? }, pagination): Promise<{ rows, total }>` — list `Incident` rows.
- `getIncidentDetail(id): Promise<{ incident, affectedTenants, affectedIntegrations, timeline, certInTimer }>` — detail. `certInTimer` = countdown from `createdAt + 6 hours` (for cyber incidents). If > 6 hours + `certInReported = false`, flag as breached.
- `createIncident(adminCtx, params: { title, severity, impact: { affectedTenants, affectedIntegrations } }): Promise<Incident>` — create. If severity is SEV1/SEV2 + it's a cyber incident, start 6-hour CERT-In timer. Auto-message Slack #engineering + on-call. Audit log.
- `acknowledgeIncident(adminCtx, id): Promise<void>` — set `status = "investigating"` + `acknowledgedBy` + `acknowledgedAt`. Stop the on-call escalation timer. Audit log.
- `resolveIncident(adminCtx, id, params: { postMortemUrl? }): Promise<void>` — set `status = "resolved"` + `resolvedAt`. If cyber incident + `certInReported = false`, generate CERT-In report (Annexure I) + auto-submit (for v1, just generate + email to compliance officer). Audit log.
- `generateCertInReport(adminCtx, incidentId): Promise<{ fileUrl }>` — generate CERT-In Annexure I report. Create `ComplianceReport` (type: "cert_in"). Audit log.
- `getOnCallSchedule(): Promise<{ primary, secondary, weekStart }>` — current on-call (engineering rotation).
- `updateOnCallSchedule(adminCtx, params: { primaryAdminId, secondaryAdminId, weekStart }): Promise<void>` — update. Audit log. Engineering lead only.
- `escalationPolicy(): Promise<void>` — cron job (every 5 min). For active incidents not acknowledged within L1 timeout (15 min), escalate to L2 (admin, 30 min). For L2 not acknowledged, escalate to L3 (super_admin, 60 min). Send Slack messages.

#### 4.1.5 — `src/lib/admin/reseller-service.ts` (~200 LOC)

Exports:
- `listResellers(filters: { status?, tenantCountMin?, mrrMin? }, pagination): Promise<{ rows, total }>` — list `Reseller` rows. Compute tenant count + MRR from `ResellerTenant` + `Tenant` + `Subscription`.
- `getResellerDetail(id): Promise<{ reseller, tenants, revenueShare }>` — detail. `revenueShare` = (sum of MRR of reseller's tenants) × revenueSharePercent.
- `createReseller(adminCtx, params: { name, logoUrl?, primaryColor?, customDomain, revenueSharePercent, contactName, contactEmail, contactPhone }): Promise<Reseller>` — create. Audit log. Super_admin only.
- `updateReseller(adminCtx, id, patch): Promise<void>` — edit. Audit log. Super_admin only.
- `suspendReseller(adminCtx, id, reason): Promise<void>` — set `status = "suspended"`. Reseller's tenants stay active but reseller cannot onboard new tenants. Audit log. Super_admin only.
- `reinstateReseller(adminCtx, id): Promise<void>` — set `status = "active"`. Audit log. Super_admin only.
- `listResellerTenants(resellerId, pagination): Promise<{ rows, total }>` — list `ResellerTenant` for this reseller.
- `addResellerTenant(adminCtx, resellerId, tenantId): Promise<ResellerTenant>` — add. Audit log.
- `removeResellerTenant(adminCtx, resellerId, tenantId): Promise<void>` — remove. Audit log.
- `revenueSharePayouts(adminCtx, resellerId, month): Promise<{ grossMrr, revenueSharePercent, payoutAmount, payoutStatus }>` — monthly payout calculation. Auto-generate payout invoice on the 1st of each month. Process via Razorpay X. Audit log.
- `applyBrandingToAdminPortal(reseller): { logoUrl, primaryColor, secondaryColor, accentColor, customDomain }` — return branding config. The admin layout checks for reseller branding via the `X-Reseller-Domain` header (or subdomain `admin.<reseller-domain>.com`).
- `applyBrandingToEmail(reseller, emailHtml): string` — string replace MindStack with reseller.appName + colors.
- `applyBrandingToWhatsApp(reseller, message): string` — append reseller signature.

#### 4.1.6 — `src/lib/admin/kb-service.ts` (~200 LOC)

Exports:
- `listArticles(filters: { category?, tags?, lastEditedFrom?, search? }, pagination): Promise<{ rows, total }>` — list `KnowledgeArticle`. Search via `ILIKE` on title + body (BM25 for v2).
- `getArticleDetail(slug): Promise<{ article, versionHistory, editHistory }>` — detail + version history (all versions) + edit history (`AdminAuditLog` for this article).
- `createArticle(adminCtx, params: { title, body, category, tagsJson, slug }): Promise<KnowledgeArticle>` — create. Version 1. Audit log.
- `updateArticle(adminCtx, slug, patch: { title?, body?, category?, tagsJson? }): Promise<KnowledgeArticle>` — update. Increment `version`. Save old version (for diff view). Audit log.
- `restoreArticleVersion(adminCtx, slug, version: number): Promise<KnowledgeArticle>` — restore an old version. Audit log.
- `searchArticles(query: string): Promise<{ rows, score }>` — BM25 search (or simple `ILIKE` for v1).
- `linkTicketToArticle(ticketId, slug): Promise<void>` — link (stored in `SupportTicket.tagsJson`).
- `suggestArticlesForTicket(ticketSubject, ticketBody): Promise<KnowledgeArticle[]>` — auto-suggest based on ticket text (BM25 or keyword match).

### Step 4.2 — Create ~25 new API routes under `/api/v1/admin/`

**Analytics routes (6):**
- `GET /api/v1/admin/analytics?range=24h|7d|30d|90d|custom&fromDate=&toDate=` — platform-wide.
- `GET /api/v1/admin/analytics/per-vertical?range=&vertical=` — per-vertical.
- `GET /api/v1/admin/analytics/per-plan?range=&planTier=` — per-plan.
- `GET /api/v1/admin/analytics/funnel?range=&vertical=` — funnel.
- `GET /api/v1/admin/analytics/retention?cohortMonth=&vertical=&planTier=` — retention.
- `GET /api/v1/admin/analytics/ai-cost?range=&groupBy=tenant|role|tool` — AI cost.
- `GET /api/v1/admin/analytics/errors?range=&route=` — error monitoring.
- `GET /api/v1/admin/analytics/realtime` — real-time active users.
- `POST /api/v1/admin/analytics/custom` — custom report builder.
- `POST /api/v1/admin/analytics/export` — export (CSV/JSON/PDF).

**Integration routes (5):**
- `GET /api/v1/admin/integrations` — list.
- `GET /api/v1/admin/integrations/[name]` — detail.
- `POST /api/v1/admin/integrations/[name]/rotate-key` — rotate (engineering only).
- `POST /api/v1/admin/integrations/[name]/test-webhook` — test (engineering only).
- `POST /api/v1/admin/integrations/[name]/disable` — disable (super_admin only).
- `POST /api/v1/admin/integrations/[name]/enable` — enable (super_admin only).
- `GET /api/v1/admin/integrations/pos?connector=&tenantId=` — POS connectors.
- `POST /api/v1/admin/integrations/pos/[tenantId]/sync` — trigger sync.

**Report routes (3):**
- `GET /api/v1/admin/reports/scheduled?isActive=&limit=50&offset=0` — list.
- `POST /api/v1/admin/reports/scheduled` — create.
- `GET /api/v1/admin/reports/scheduled/[id]` — detail.
- `PATCH /api/v1/admin/reports/scheduled/[id]` — edit.
- `DELETE /api/v1/admin/reports/scheduled/[id]` — delete.
- `POST /api/v1/admin/reports/scheduled/[id]/run` — run now.
- `POST /api/v1/admin/reports/on-demand` — generate on demand.
- `GET /api/v1/admin/reports/regulatory?type=gst|dpdp|cert_in|rbi|trai&period=` — regulatory.

**Incident routes (3):**
- `GET /api/v1/admin/incidents?status=&severity=&fromDate=&toDate=&limit=50&offset=0` — list.
- `POST /api/v1/admin/incidents` — create.
- `GET /api/v1/admin/incidents/[id]` — detail.
- `POST /api/v1/admin/incidents/[id]/acknowledge` — acknowledge.
- `POST /api/v1/admin/incidents/[id]/resolve` — resolve.
- `POST /api/v1/admin/incidents/[id]/cert-in-report` — generate CERT-In report.
- `GET /api/v1/admin/incidents/on-call` — current on-call.
- `PATCH /api/v1/admin/incidents/on-call` — update on-call (engineering lead only).

**White-label routes (3):**
- `GET /api/v1/admin/resellers?status=&tenantCountMin=&mrrMin=&limit=50&offset=0` — list.
- `POST /api/v1/admin/resellers` — create (super_admin only).
- `GET /api/v1/admin/resellers/[id]` — detail.
- `PATCH /api/v1/admin/resellers/[id]` — edit (super_admin only).
- `POST /api/v1/admin/resellers/[id]/suspend` — suspend (super_admin only).
- `POST /api/v1/admin/resellers/[id]/reinstate` — reinstate (super_admin only).
- `GET /api/v1/admin/resellers/[id]/tenants` — list reseller tenants.
- `POST /api/v1/admin/resellers/[id]/tenants` — add.
- `DELETE /api/v1/admin/resellers/[id]/tenants/[tenantId]` — remove.
- `POST /api/v1/admin/resellers/[id]/payout` — process monthly payout.

**Knowledge base routes (3):**
- `GET /api/v1/admin/kb?category=&tags=&lastEditedFrom=&search=&limit=50&offset=0` — list.
- `POST /api/v1/admin/kb` — create.
- `GET /api/v1/admin/kb/[slug]` — detail.
- `PATCH /api/v1/admin/kb/[slug]` — edit.
- `POST /api/v1/admin/kb/[slug]/restore` — restore old version.
- `GET /api/v1/admin/kb/search?q=` — search.
- `POST /api/v1/admin/kb/suggest` — suggest for ticket (body: `{ ticketSubject, ticketBody }`).

**Settings routes (1):**
- `GET /api/v1/admin/settings` — global admin settings (retention periods, alert rules, on-call schedule, IP allowlist config).
- `PATCH /api/v1/admin/settings` — update (super_admin only).

### Step 4.3 — Create 9 admin UI pages

- `src/app/admin/analytics/page.tsx` — analytics suite. Tabs: Platform | Per-vertical | Per-plan | Funnel | Retention | AI cost | Errors | Real-time | Custom report builder.
- `src/app/admin/integrations/page.tsx` — integration list. 11 integrations with status.
- `src/app/admin/integrations/[name]/page.tsx` — per-integration detail. Status + webhook + per-tenant + delivery log + actions.
- `src/app/admin/reports/page.tsx` — reports. Tabs: Scheduled | On-demand | Regulatory.
- `src/app/admin/incidents/page.tsx` — incident management. List + create + on-call schedule.
- `src/app/admin/incidents/[id]/page.tsx` — per-incident detail. 6-hour CERT-In timer + timeline + actions.
- `src/app/admin/white-label/page.tsx` — reseller management. List + create + detail (with tenants + revenue share).
- `src/app/admin/kb/page.tsx` — internal KB. Article list + search + categories.
- `src/app/admin/kb/[slug]/page.tsx` — per-article detail. Markdown editor + version history + edit history.
- `src/app/admin/settings/page.tsx` — admin settings (super_admin only).

### Step 4.4 — Add cron jobs

- Every 5 min: `integration-service.healthCheck()` + `incident-service.escalationPolicy()`.
- Every minute: `report-service.scheduleCron()`.
- Daily 8 AM: onboarding reminders (already in Phase 2).
- Daily 2 AM: `compliance-service.enforceRetentionPolicy()` (already in Phase 2).
- 1st of each month: `reseller-service.revenueSharePayouts()` for all active resellers.

### Step 4.5 — Deprecate `admin-tab.tsx`

After Phase 4 completes:
- Add a deprecation banner to `admin-tab.tsx`: "This admin tab is deprecated. Please use the new admin console at `/admin`."
- Add a redirect button: "Go to new admin console".
- Do NOT remove `admin-tab.tsx` yet — keep it for one release cycle (4 weeks) as a fallback. Remove in a future cleanup.

### Step 4.6 — Write 5 test files (~200 assertions)

1. **`tests/admin-analytics.test.ts`** (~45 assertions):
   - `platformWide` — all 8 metrics (mrr, arr, churn, conversion, active, queryVolume, aiCost, errorRate).
   - `perVertical` — 12 verticals with metrics.
   - `perPlan` — 9 plans with metrics.
   - `funnel` — 6 steps with counts + conversion + avg time.
   - `retention` — D1/D7/D30 for a cohort.
   - `aiCost` — group by tenant/role/tool.
   - `errorMonitoring` — 5xx + 4xx rates + top error routes.
   - `realtimeActiveUsers` — concurrent tenants + admins.
   - `customReportBuilder` — metrics + dimensions + filters → rows + columns.
   - `exportReport` — CSV + JSON + PDF.
   - `getDashboardData` — role-aware (support_agent sees support-only; billing_agent sees billing-only).

2. **`tests/admin-integration.test.ts`** (~40 assertions):
   - `listIntegrations` — 11 integrations with status.
   - `getIntegrationDetail` — status + webhook + masked keys + per-tenant + delivery log.
   - `rotateApiKey` — new key generated, old key retired after 7 days. Audit log. Engineering only.
   - `testWebhook` — test event sent, delivery verified. Audit log. Engineering only.
   - `disableIntegration` — status → down. All API routes return 503. Audit log. Super_admin only.
   - `enableIntegration` — status → up. Audit log. Super_admin only.
   - `healthCheck` — uptime 24h/7d updated. Status change creates SystemAlert.
   - `getPosConnectorManagement` — per-connector + per-tenant.
   - `triggerPosSync` — sync triggered. Audit log.

3. **`tests/admin-report.test.ts`** (~40 assertions):
   - `listScheduledReports` — paginated.
   - `createScheduledReport` — created with cron schedule. Audit log.
   - `runScheduledReport` — report generated, uploaded, delivered. `lastRunAt` + `nextRunAt` updated.
   - `generateOnDemandReport` — small report synchronous, large report async.
   - `deliverReport` — email + Slack + Google Sheets.
   - `regulatoryReports` — GST GSTR-1/3B/9, DPDP annual, CERT-In quarterly/annual, RBI monthly, TRAI quarterly.
   - `scheduleCron` — finds due reports, runs them.

4. **`tests/admin-incident.test.ts`** (~40 assertions):
   - `listIncidents` — paginated. Filters (status, severity, date).
   - `getIncidentDetail` — with `certInTimer` countdown.
   - `createIncident` — SEV1/SEV2 cyber incident starts 6-hour timer. Slack + on-call notified. Audit log.
   - `acknowledgeIncident` — status → investigating. Escalation timer stopped. Audit log.
   - `resolveIncident` — status → resolved. CERT-In report generated if cyber + not reported. Audit log.
   - `generateCertInReport` — Annexure I format. ComplianceReport created. Audit log.
   - `getOnCallSchedule` — primary + secondary for current week.
   - `updateOnCallSchedule` — updated. Audit log. Engineering lead only.
   - `escalationPolicy` — L1 → L2 → L3 auto-escalation after timeout. Slack messages sent.

5. **`tests/admin-white-label.test.ts`** (~35 assertions):
   - `listResellers` — paginated. Filters (status, tenant count, MRR).
   - `getResellerDetail` — reseller + tenants + revenue share.
   - `createReseller` — created. Audit log. Super_admin only.
   - `updateReseller` — updated. Audit log. Super_admin only.
   - `suspendReseller` — status → suspended. Tenants stay active. Audit log. Super_admin only.
   - `reinstateReseller` — status → active. Audit log. Super_admin only.
   - `listResellerTenants` — paginated.
   - `addResellerTenant` + `removeResellerTenant` — add/remove. Audit log.
   - `revenueSharePayouts` — monthly calculation (gross MRR × % = payout). Auto-generate invoice. Process via Razorpay X (mock). Audit log.
   - `applyBrandingToAdminPortal` — branding config returned.
   - `applyBrandingToEmail` — MindStack replaced with reseller.appName + colors.
   - `applyBrandingToWhatsApp` — reseller signature appended.

### Step 4.7 — Phase 4 acceptance

```bash
cd /home/z/my-project
bun run db:push                                  # 1. Schema unchanged — verify
bun run lint                                     # 2. Lint 0 errors
bun tests/admin-analytics.test.ts                # 3. Tests pass
bun tests/admin-integration.test.ts
bun tests/admin-report.test.ts
bun tests/admin-incident.test.ts
bun tests/admin-white-label.test.ts
bun run dev &                                    # 4. Dev server compiles
sleep 10
# 5. Login as admin → /admin → navigate to Analytics → all tabs load
# 6. Custom report builder → generate CSV
# 7. Navigate to Integrations → 11 integrations with status
# 8. Rotate a key → old key retired after 7 days
# 9. Navigate to Reports → schedule a weekly MRR report
# 10. Navigate to Incidents → create a SEV1 cyber incident → 6-hour timer starts
# 11. Navigate to White-Label → create a reseller → add a tenant → revenue share calculated
# 12. Navigate to KB → create an article → search → link to a ticket
# 13. All Phase 1 + 2 + 3 tests still pass (no regression)
# 14. admin-tab.tsx shows deprecation banner
```

### Step 4.8 — Deliverables + worklog

Save report to `/home/z/my-project/backups/ADMIN-PANEL-20261012/PHASE4-IMPLEMENTATION/IMPLEMENTATION-REPORT.md`. Append worklog `ADMIN-PANEL-PHASE4-IMPL-20261012`. Commit: `Admin Panel Phase 4 — Analytics + Integrations + Reports + Incidents + White-Label + KB: 6 lib files + 25 API routes + 9 UI pages + 5 test files (~200 assertions) — ADMIN PANEL COMPLETE`.

---

## FINAL ACCEPTANCE — All 4 Phases Complete

After Phase 4, verify the full admin panel:

- [ ] `bun run db:push` succeeds with 25 new `Admin*` models (Phase 1).
- [ ] `bun run lint` — 0 errors.
- [ ] All 21 admin test files pass (~780 assertions):
  - Phase 1 (6 files, ~180 assertions): admin-auth, admin-tenant, admin-team, admin-audit-log, admin-rbac, admin-dashboard.
  - Phase 2 (5 files, ~200 assertions): admin-support-ticket, admin-billing, admin-onboarding, admin-compliance, admin-impersonation.
  - Phase 3 (5 files, ~200 assertions): admin-ai-employee, admin-copilot-tool, admin-asset-promo, admin-feature-flag, admin-ai-governance.
  - Phase 4 (5 files, ~200 assertions): admin-analytics, admin-integration, admin-report, admin-incident, admin-white-label.
- [ ] Dev server compiles + admin login flow works end-to-end.
- [ ] All 7 admin personas can log in + see their RBAC-filtered sidebar.
- [ ] Super admin dashboard loads in < 2 seconds.
- [ ] Tenant management: list + detail + suspend/reactivate/cancel/impersonate/delete.
- [ ] Team management: invite + roles + permissions + deactivate + session revoke.
- [ ] Support ticketing: inbox + ticket detail + conversation + SLA + round-robin + canned responses + CSAT.
- [ ] Billing: subscriptions + refunds + credits + prorate + reconciliation + GST invoices + dunning.
- [ ] Onboarding: list + assign + remind + complete-on-behalf + funnel analytics.
- [ ] Compliance: DSAR + data export + data deletion + 30-day grace + GST returns + CERT-In + RBI + TRAI.
- [ ] Impersonation: time-limited + read-only by default + audit + tenant notification.
- [ ] AI Employees: list + ROI + config + tick monitor + learning + budget + supervisor.
- [ ] Copilot Tools: 1,652 tools list + enable/disable + examples + description + health + edges.
- [ ] ASSET Promos: review queue + approve/reject + compliance + trusted + suspended.
- [ ] Feature Flags: CRUD + per-tenant + per-plan + per-vertical + gradual + A/B + kill switch.
- [ ] Analytics: platform + per-vertical + per-plan + funnel + retention + AI cost + errors + realtime + custom.
- [ ] Integrations: 11 integrations + rotate key + test webhook + per-tenant + delivery log.
- [ ] Reports: scheduled + on-demand + custom + delivery + regulatory.
- [ ] Incidents: create + acknowledge + resolve + post-mortem + 6-hour CERT-In + on-call.
- [ ] White-Label: resellers + revenue share + branding applied.
- [ ] Internal KB: articles + search + categories + version history + link to tickets.
- [ ] Existing 17 admin routes still work (no regression).
- [ ] `admin-tab.tsx` shows deprecation banner.
- [ ] All admin actions are audit-logged.
- [ ] RBAC enforced on all 127 admin routes.

**Total admin panel deliverables:**
- 25 new `Admin*` Prisma models.
- ~127 total admin API routes (17 existing + ~110 new).
- 22 new admin lib files under `src/lib/admin/`.
- ~30 new admin UI pages under `src/app/admin/`.
- 21 new admin test files with ~780 assertions.
- RBAC: 7 admin roles × 19 sections.
- Compliance: DPDP + GST + CERT-In + RBI + TRAI + IT Rules 2021.

---

## CRITICAL — DO NOT

- DO NOT modify Phase 1/2/3 lib files or routes (extend only if absolutely necessary).
- DO NOT break Phase 1/2/3 tests — re-run all 16 prior tests after Phase 4.
- DO NOT skip RBAC + audit log on any Phase 4 route.
- DO NOT remove `admin-tab.tsx` — just add the deprecation banner. Removal is a future cleanup.
- DO NOT skip the 6-hour CERT-In timer for cyber incidents.
- DO NOT skip the reseller revenue share auto-calculation + monthly payout.
- DO NOT use `bun run build`.

---

## END OF PHASE 4 — ADMIN PANEL COMPLETE

The MindStack AI Admin Panel is now production-ready. The team can:
- Log in as 7 different admin personas with granular RBAC.
- Manage all 11 verticals + 14 core layers + 1,652 Copilot tools + 7 AI Employees from one console.
- Handle support tickets with SLA + CSAT + round-robin.
- Manage billing with refunds + prorate + GST + dunning.
- Onboard new tenants with funnel analytics.
- Comply with DPDP (30-day DSAR + 72-hour breach) + GST + CERT-In (6-hour) + RBI + TRAI.
- Govern AI Employees + Copilot tools with ROI + budget + supervisor logs.
- Review ASSET promotions with compliance officer approval.
- Manage feature flags with gradual rollout + kill switch.
- Monitor platform health with real-time analytics + error monitoring.
- Manage 11 integrations with key rotation + webhook testing.
- Schedule + generate + deliver regulatory reports.
- Manage incidents with 6-hour CERT-In timer + on-call rotation.
- White-label the admin portal for resellers with revenue share.
- Maintain an internal KB linked to support tickets.

The next step is to execute Phase 1 → 2 → 3 → 4 in order, with full testing + Agent Browser verification at each phase.
