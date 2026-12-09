# ADMIN-PANEL — PHASE 2 — SUPPORT + BILLING + ONBOARDING + COMPLIANCE + IMPEERSONATION — IMPLEMENTATION PROMPT

> **Self-contained implementation prompt for Phase 2 of the MindStack AI Admin Panel.**
> **Phase 2 builds on the Phase 1 foundation: support ticketing + billing admin + onboarding management + compliance + impersonation.**
> **Estimated LOC: ~7,000. Estimated effort: 6-8 weeks.**
> **Phase 2 MUST start AFTER Phase 1 completes — it depends on the `AdminUser` + `AdminAuditLog` + `getAdminAuthContext` + `assertCanAccess` + `writeAdminAuditLog` foundation.**

---

## MISSION

Implement Phase 2 of the MindStack AI Admin Panel PRD (`/home/z/my-project/backups/ADMIN-PANEL-20261012/PRD-v1.md` §5 Phase 2). Build: support ticketing (inbox + ticket detail + conversation + SLA + round-robin + canned responses + CSAT + KB integration), billing admin (subscriptions + refunds + credits + prorate + Razorpay config + reconciliation + GST invoices + dunning + add-on catalog), onboarding management (list + assign + remind + complete-on-behalf + funnel analytics), compliance (DSAR + data export + data deletion + DPDP 30-day grace + GST returns + CERT-In + RBI + TRAI + retention), and impersonation (time-limited JWT + read-only by default + audit log + tenant notification).

After Phase 2, the MindStack support/billing/onboarding/compliance teams can do their day-to-day work entirely from the admin console — no more direct DB access, no more Notion + Slack workarounds.

---

## CONTEXT — Files to read FIRST (mandatory)

1. **`/home/z/my-project/worklog.md`** — read the last 200 lines, especially the `ADMIN-PANEL-PHASE1-IMPL-20261012` entry. Understand:
   - The 25 new `Admin*` models created (schema + db:push done)
   - The 5 lib files created (`auth-service.ts`, `rbac-service.ts`, `audit-log-service.ts`, `tenant-service.ts`, `team-service.ts`)
   - The `getAdminAuthContext` + `assertCanAccess` + `writeAdminAuditLog` pattern established
   - The admin UI layout + login + dashboard + tenants + team + audit-log pages created
   - The 6 Phase 1 test files (all passing)
   - The seed script `prisma/seed-admin-roles.ts` (7 roles + first super_admin)

2. **`/home/z/my-project/backups/ADMIN-PANEL-20261012/PRD-v1.md`** — read:
   - §3.4 Support Ticketing (11 features + acceptance criteria)
   - §3.5 Billing + Subscription Management (9 features + acceptance criteria)
   - §3.11 Impersonation (8 features + acceptance criteria)
   - §3.14 Onboarding Management (5 features + acceptance criteria)
   - §3.15 Compliance + DPDP/Privacy (10 features + acceptance criteria)
   - §4.2 API routes (Phase 2 routes: Support 8, Billing 10, Onboarding 4, Compliance 8, Impersonation 2)
   - §4.3 Lib files (Phase 2 lib files: support-ticket-service, billing-service, onboarding-service, compliance-service, impersonation-service)
   - §4.4 UI — admin route group (Phase 2 pages: support inbox, ticket detail, billing dashboard, subscription detail, refund queue, reconciliation, onboarding list, onboarding detail, compliance dashboard, DSAR detail)

3. **`/home/z/my-project/backups/ADMIN-PANEL-20261012/INVENTORY.md`** — read:
   - §5 Billing inventory (Subscription model, plan tiers, Razorpay routes — Phase 2 extends these)
   - §3.1 Existing admin routes (the existing `/api/v1/admin/billing/add-on`, `/admin/subscription`, `/admin/customer-data-requests` — Phase 2 extends, doesn't replace)

4. **`/home/z/my-project/backups/ADMIN-PANEL-20261012/RESEARCH.md`** — read:
   - §1.2 Intercom Console (ticketing UI patterns)
   - §1.12 Zendesk Admin (SLA policies, macros, CSAT)
   - §1.13 HubSpot Admin (pipeline stages)
   - §2.1 DPDP Act 2023 (72-hour breach, 30-day DSAR, ₹250 crore penalty)
   - §2.2 GST for SaaS (18% GST, HSN 998314, e-invoice via IRP, GSTR-1/3B/9)
   - §2.3 RBI payment aggregator rules (7-day refund TAT, UPI AutoPay, tokenization)
   - §2.4 CERT-In 6-hour incident reporting
   - §2.5 TRAI DLT + NDNC
   - §3.5 Billing admin (dunning, prorate, credit notes, refund approval)
   - §3.6 Support ticketing SLA
   - §3.9 Compliance dashboards

5. **`/home/z/my-project/src/lib/admin/`** — read all 5 Phase 1 lib files to understand the established patterns (`getAdminAuthContext`, `assertCanAccess`, `writeAdminAuditLog`).

6. **`/home/z/my-project/src/lib/razorpay-service.ts`** — existing Razorpay integration. Phase 2 billing uses `createCustomerOrderPayment`, `verifyHmacWebhookSignature`, and adds `refund()` + `createPayout()` (if not already present).

7. **`/home/z/my-project/prisma/schema.prisma`** — verify the Phase 1 models are present: `AdminUser`, `AdminAuditLog`, `SupportTicket`, `SupportTicketMessage`, `BillingAdjustment`, `OnboardingChecklist`, `DataExportRequest`, `DataDeletionRequest`, `ImpersonationSession`, `ComplianceReport`, `CannedResponse`, `KnowledgeArticle`.

---

## PHASE 2 — STEP-BY-STEP IMPLEMENTATION

### Step 2.1 — Create 5 lib files under `src/lib/admin/`

#### 2.1.1 — `src/lib/admin/support-ticket-service.ts` (~400 LOC)

Exports:
- `createTicket(params: { tenantId, subject, body, category?, priority?, source?, tagsJson? }, adminCtx): Promise<SupportTicket>` — auto-classify category via LLM (use `createChatWithRetry` with a simple classification prompt: "Classify this support ticket into billing|technical|onboarding|feature_request|complaint|other. Ticket: {subject} {body}. Return only the category.") — for v1, skip LLM + use keyword rules (urgent if "down"/"broken"/"refund now"; category keyword detection). Auto-set priority by keywords. Auto-assign via round-robin. Set `slaResponseBy` + `slaResolveBy` based on priority (urgent: 15min/4h, high: 1h/24h, medium: 4h/72h, low: 24h/168h). Create `SupportTicket` row. Audit log.
- `assignTicket(ticketId, assignedToId, adminCtx): Promise<SupportTicket>` — re-assign. Audit log.
- `addMessage(ticketId, params: { fromAdminId?, fromTenantUserId?, body, attachmentsJson?, isInternal? }, adminCtx): Promise<SupportTicketMessage>` — append to conversation. If first admin message, set `firstResponseAt`. Audit log.
- `resolveTicket(ticketId, adminCtx): Promise<SupportTicket>` — set `status = "resolved"`, `resolvedAt = now`. Trigger CSAT survey (create `AdminNotification` for the tenant + email). Audit log.
- `escalateTicket(ticketId, adminCtx): Promise<SupportTicket>` — set `status = "pending"`. Auto-create Slack message (via `fetch(SLACK_WEBHOOK_URL, { method: "POST", body: JSON.stringify({ text: "Ticket escalated: ..." }) })`). Auto-create GitHub issue (via GitHub API — for v1, just log the escalation; GitHub integration is v2). Audit log.
- `slaCheck(): Promise<{ breached: SupportTicket[] }>` — cron job (every 5 min). Find tickets where `slaResponseBy < now AND firstResponseAt IS NULL` OR `slaResolveBy < now AND resolvedAt IS NULL`. Create `SystemAlert` for each breached ticket. Auto-escalate breached urgent/high tickets to super_admin.
- `autoAssign(): Promise<SupportTicket>` — round-robin. Find available agents (role in `support_agent` + `admin` + `availability = "available"` + `isActive = true`). Pick the one with the fewest open tickets. Assign. If no available agent, leave unassigned + create `SystemAlert`.
- `csatCheck(): Promise<void>` — cron job (daily). For tickets resolved 24 hours ago, send CSAT survey (email + in-app `AdminNotification`). Update `csatScore` when tenant responds (via a public CSAT route — see Step 2.3).
- `getCannedResponses(filters: { category?, search? }): Promise<CannedResponse[]>` — list.
- `createCannedResponse(params: { title, body, category }, adminCtx): Promise<CannedResponse>` — create. Audit log.
- `linkTicketToKb(ticketId, kbArticleSlug, adminCtx): Promise<void>` — link (stored in `SupportTicket.tagsJson` or a new `ticketKbLinks` JSON field). Audit log.
- `ticketAnalytics(filters: { fromDate, toDate, category?, priority?, assignedToId? }): Promise<{ avgResponseTime, avgResolutionTime, csat, ticketsPerAgent, ticketsPerCategory, ticketsPerSource, slaBreachRate }>` — analytics for the support dashboard.

#### 2.1.2 — `src/lib/admin/billing-service.ts` (~400 LOC)

Exports:
- `listSubscriptions(filters: { planTier?, status?, mrrMin?, mrrMax?, trialEndsAtFrom?, dunningStatus? }, pagination): Promise<{ rows, total }>` — list `Subscription` rows joined with `Tenant`. Compute MRR per subscription (plan amount + add-ons).
- `getSubscriptionDetail(subscriptionId): Promise<{ plan, addOns, monthlyAmount, annualAmount, nextRenewalDate, paymentHistory, upcomingInvoice, dunningStatus }>` — full detail.
- `changePlan(adminCtx, subscriptionId, newPlanTier, prorate: boolean): Promise<{ creditNoteAmount?, additionalInvoiceAmount? }>` — calculate prorate: credit for unused time on old plan + charge for remaining time on new plan. Update `Subscription.planTier`. If prorate, create credit note `UniversalInvoice` (kind = "credit_note") for the credit + additional `UniversalInvoice` for the charge. Audit log. Email to tenant.
- `cancelSubscription(adminCtx, subscriptionId, reason, immediate: boolean): Promise<void>` — if immediate, cancel now. If end-of-period, set `Subscription.cancelAtPeriodEnd = true`. Audit log. Email to tenant.
- `issueRefund(adminCtx, subscriptionId, params: { amount, reason, razorpayPaymentId }): Promise<BillingAdjustment>` — create `BillingAdjustment` row (status: "pending"). If amount ≤ ₹10K + adminCtx.role is `billing_agent`, auto-approve + execute. If amount > ₹10K, require super_admin approval (status: "pending" until approved). Execute: call `razorpay-service.refund()` (or `razorpay.payments.refund(razorpayPaymentId, { amount: amountPaise })` via the Razorpay SDK). Create credit note `UniversalInvoice` (kind = "credit_note", negative amount). Update `UniversalPayment.status = "refunded"`. Audit log. Email to tenant.
- `approveRefund(adminCtx, adjustmentId): Promise<void>` — super_admin approves. Set `BillingAdjustment.status = "approved"` + `approvedBy` + `approvedAt`. Then execute (call `issueRefund` execution logic). Audit log.
- `issueCredit(adminCtx, subscriptionId, params: { amount, reason, expiryDays? }): Promise<BillingAdjustment>` — create `BillingAdjustment` (type: "credit", status: "pending" or auto-approved if ≤ ₹10K). Create credit `UniversalInvoice` (negative amount). Credit applied to next renewal. Audit log. Email to tenant.
- `approveCredit(adminCtx, adjustmentId): Promise<void>` — super_admin approves. Audit log.
- `waiveInvoice(adminCtx, invoiceId, reason): Promise<void>` — super_admin only. Set `UniversalInvoice.status = "waived"`. Audit log. Email to tenant.
- `extendTrial(adminCtx, subscriptionId, extensionDays, reason): Promise<void>` — if extensionDays ≤ 14 + role is `billing_agent`, auto-approve. If > 14, require super_admin. Update `Subscription.trialEndsAt += extensionDays`. Audit log. Email to tenant.
- `reconcilePayouts(adminCtx, params: { month }): Promise<{ matched: number, missingInRazorpay: number, missingInMindstack: number, amountMismatch: number, discrepancies: any[] }>` — import Razorpay settlements CSV (admin uploads via the UI). Match against `UniversalPayment` rows by `razorpayPaymentId`. Flag discrepancies. Generate reconciliation report. Audit log.
- `generateGstInvoice(adminCtx, subscriptionId): Promise<{ invoiceUrl, irn?, qrCodeUrl? }>` — verify tenant has GSTIN. Generate e-invoice via IRP (for v1, generate a regular invoice + skip IRP — IRP integration is v2). Create `UniversalInvoice` with HSN 998314, GST split (CGST+SGST intra-state, IGST inter-state). Generate PDF. Email to tenant's billing email. Audit log.
- `dunningManagement(): Promise<void>` — cron job (daily). Find subscriptions with `status = "past_due"`. For each, check Razorpay smart retry schedule. If next retry is due, trigger retry. If retries exhausted, send dunning email + set `status = "cancelled"` after 14 days.
- `addOnCatalogList(): Promise<AddOn[]>` — list add-ons.
- `addOnCatalogCreate(adminCtx, params: { name, description, pricePaise, status }): Promise<AddOn>` — super_admin only. Audit log.

#### 2.1.3 — `src/lib/admin/onboarding-service.ts` (~250 LOC)

Exports:
- `listOnboardingTenants(filters: { businessType?, completionPctMin?, completionPctMax?, signupDateFrom?, assignedSpecialistId? }, pagination): Promise<{ rows, total }>` — list tenants where `profileComplete = false`. Compute completion % from `OnboardingChecklist` (5 steps → 0-100%). Join with `Tenant` for name + businessType + signupDate.
- `getOnboardingDetail(tenantId): Promise<{ steps: { step1Named, step2Uploaded, step3Whatsapp, step4Widget, step5Test }, assignedSpecialistId, lastActivityAt, lastReminderSentAt, lastCallAt, lastCallNotes }>` — detail.
- `assignSpecialist(adminCtx, tenantId, specialistId): Promise<void>` — update `OnboardingChecklist.assignedSpecialistId`. Audit log.
- `sendReminder(adminCtx, tenantId, channel: "email"|"whatsapp"): Promise<void>` — send reminder. Email via Mailgun/SendGrid (use existing email service). WhatsApp via `whatsapp-service.sendTemplateMessage`. Update `OnboardingChecklist.lastReminderSentAt`. Audit log.
- `logCall(adminCtx, tenantId, params: { outcome: "reached"|"voicemail"|"no-answer", notes }): Promise<void>` — update `OnboardingChecklist.lastCallAt` + `lastCallNotes`. Audit log.
- `completeStepOnBehalf(adminCtx, tenantId, step: 1|2|3|4|5, consent: boolean): Promise<void>` — if `!consent`, throw "Consent required". Update `OnboardingChecklist.stepN = true`. If all 5 steps done, set `Tenant.profileComplete = true` + `OnboardingChecklist.completedAt = now`. Audit log.
- `funnelAnalytics(filters: { fromDate, toDate, businessType? }): Promise<{ step1Count, step1CompletionRate, step2Count, step2CompletionRate, ..., avgTimePerStep: { step1: number, step2: number, ... }, dropOffPoints: any[] }>` — funnel analytics.

#### 2.1.4 — `src/lib/admin/compliance-service.ts` (~400 LOC)

Exports:
- `listDsars(filters: { status?, type?, dueByFrom?, dueByTo? }, pagination): Promise<{ rows, total }>` — list `CustomerDataRequest` (existing model — Phase 2 extends it). Compute `dueBy = requestedAt + 30 days` (DPDP mandate).
- `processExport(adminCtx, dsarId): Promise<{ downloadUrl, expiresAt }>` — gather all tenant data:
  - Query all models with `tenantId` (User, Tenant, Chatbot, KnowledgeDocument, DocumentChunk, Conversation, Message, AiActionProposal, AiActionLog, UniversalInvoice, UniversalPayment, Subscription, Channel, Notification, AnalyticsEvent, + vertical-specific: Salon*, Coach*, Med*, Rest*, Kirana*, Elec*, Auto*, Msme*, Real* — ~50 models).
  - Serialize each model's rows as JSON.
  - Zip all JSON files (use `archiver` npm package — `bun add archiver`).
  - Upload to local S3-compatible storage (reuse `src/lib/coaching-erp/video-storage.ts` LocalStorage, or create a new `src/lib/admin/file-storage.ts`).
  - Generate signed download URL (7-day expiry).
  - Update `CustomerDataRequest.status = "ready"`.
  - Create `DataExportRequest` row with `downloadUrl` + `expiresAt`.
  - Email link to tenant's owner + compliance officer.
  - Audit log.
- `processDeletion(adminCtx, dsarId): Promise<void>` — soft delete:
  - Verify prior `DataExportRequest` completed (mandatory).
  - Create `DataDeletionRequest` with `graceEndsAt = now + 30 days` + `status = "in_grace"`.
  - Set `Tenant.status = "pending_deletion"`.
  - Email reminders at 7 days, 3 days, 1 day before grace ends (cron job).
  - After grace, hard delete (cascade across all models with `tenantId` — use `db.$transaction` with `deleteMany` for each model).
  - Update `DataDeletionRequest.status = "executed"` + `executedAt = now`.
  - Generate deletion certificate (PDF).
  - Email to tenant's owner + compliance officer.
  - Audit log.
- `cancelDeletion(adminCtx, deletionRequestId): Promise<void>` — if within grace, set `DataDeletionRequest.status = "cancelled"` + `Tenant.status = "active"`. Audit log.
- `getGstReturns(adminCtx, period): Promise<{ gstr1: any, gstr3b: any, gstr9?: any }>` — auto-generate from `UniversalInvoice` where `tenantId = MindStack's own tenant` (B2B) + `kind = "invoice"`. GSTR-1 (outward supplies), GSTR-3B (summary), GSTR-9 (annual). Export CSV + JSON for GST portal filing.
- `generateGstReturn(adminCtx, type: "gstr1"|"gstr3b"|"gstr9", period): Promise<{ fileUrl }>` — generate + save to `ComplianceReport`. Audit log.
- `getCertInIncidents(adminCtx, filters: { fromDate, toDate, severity?, status? }): Promise<{ rows, total }>` — list `Incident` rows (model created in Phase 1). For each, check 6-hour timer (if `createdAt + 6 hours < now` AND `certInReported = false`, flag as breached).
- `getRbiRefundTat(adminCtx, filters: { fromDate, toDate, breached?: boolean }): Promise<{ rows, total }>` — list refunds from `BillingAdjustment` where `type = "refund"`. For each, compute TAT = `executedAt - createdAt`. If TAT > 7 working days, flag as breached.
- `getTraiDltCompliance(adminCtx): Promise<{ registeredTemplates, unregisteredTemplates, ndncScrubbingRate, timeWindowViolations }>` — query WhatsApp/SMS templates. Flag unregistered. Check NDNC scrubbing. Check time window (10 AM - 9 PM IST).
- `enforceRetentionPolicy(adminCtx): Promise<void>` — cron job (daily). Delete `AdminAuditLog` rows older than 7 years (financial) / 3 years (general). Delete `AnalyticsEvent` older than 3 years. Delete `Conversation` + `Message` older than 3 years (configurable). Audit log.
- `getRetentionSettings(): Promise<{ financialYears: number, generalYears: number, conversationYears: number }>` — get retention config (stored in `FeatureFlag` or a new `SystemSetting` model — for v1, hardcode 7/3/3).
- `breachNotification(adminCtx, params: { title, description, affectedTenants, severity }): Promise<void>` — DPDP 72-hour breach notification. Create `Incident` + `ComplianceReport` (type: "dpdp"). Start 72-hour timer. Auto-email Data Protection Board (DPB) template + affected Data Principals template. Audit log.

#### 2.1.5 — `src/lib/admin/impersonation-service.ts` (~200 LOC)

Exports:
- `startImpersonation(adminCtx, tenantId, reason, durationMinutes, writeMode): Promise<{ jwt, expiresAt, sessionId }>` — Phase 1 created the session + JWT. Phase 2 adds:
  - **Read-only enforcement**: when `writeMode = false`, all API calls from the impersonation session that are NOT GET requests are blocked (the `getAuthContext` helper checks `impersonatedBy` + `writeMode` in the JWT payload — if `writeMode = false` + method is POST/PATCH/DELETE, return 403 "Impersonation is read-only").
  - **Write mode approval**: if `writeMode = true` + adminCtx.role is NOT `super_admin`, require super_admin approval (create a `BulkOperation`-style approval record). Super_admin approves via `/admin/approvals`.
  - **Audit log**: every API call from the impersonation session logs to `AdminAuditLog` with `actionType = "impersonated_action"` + `metadata.impersonationSessionId`.
- `endImpersonation(adminCtx, sessionId): Promise<void>` — Phase 1 ended the session. Phase 2 adds:
  - **Tenant notification**: after session ends, auto-email the tenant's owner: "MindStack support agent {adminName} accessed your account on {date} from {startTime} to {endTime} IST. Reason: {reason}. If you did not expect this, please contact us at support@mindstack.ai."
  - Audit log.
- `getActiveImpersonations(adminCtx): Promise<ImpersonationSession[]>` — list active sessions (super_admin only).
- `forceEndImpersonation(adminCtx, sessionId): Promise<void>` — super_admin can end any active impersonation. Audit log.

### Step 2.2 — Extend `getAuthContext` for impersonation read-only enforcement

Edit `/home/z/my-project/src/lib/api-helpers.ts`. Update `getAuthContext` to:
- Decode the JWT.
- If `payload.impersonatedBy` is set (impersonation JWT):
  - Check `ImpersonationSession.isActive = true` + `expiresAt > now`.
  - If `writeMode = false` + request method is POST/PATCH/DELETE/PUT, return a 403 error "Impersonation is read-only".
  - If allowed, log to `AdminAuditLog` with `actionType = "impersonated_action"` + `metadata.impersonationSessionId` + `metadata.impersonatedBy` + `metadata.action = req.method + " " + req.url`.
- Return the context with `ctx.user.id = impersonatedTenantOwnerId` + `ctx.tenant.id = tenantId` (so the API call proceeds as the tenant owner).

### Step 2.3 — Create ~32 new API routes under `/api/v1/admin/`

**Support routes (8):**
- `GET /api/v1/admin/support/tickets?status=&priority=&category=&assignedToId=&slaBreached=&limit=50&offset=0` — list.
- `POST /api/v1/admin/support/tickets` — body: `{ tenantId, subject, body, category?, priority?, source?, tagsJson? }` (create manual or auto from tenant Help).
- `GET /api/v1/admin/support/tickets/[id]` — detail.
- `POST /api/v1/admin/support/tickets/[id]/messages` — body: `{ body, attachmentsJson?, isInternal? }`.
- `POST /api/v1/admin/support/tickets/[id]/assign` — body: `{ assignedToId }`.
- `POST /api/v1/admin/support/tickets/[id]/resolve` — resolve.
- `POST /api/v1/admin/support/tickets/[id]/escalate` — escalate.
- `GET /api/v1/admin/support/canned-responses?category=&search=` — list.
- `POST /api/v1/admin/support/canned-responses` — create.
- `GET /api/v1/admin/support/analytics?fromDate=&toDate=&category=&priority=&assignedToId=` — analytics.

**Public CSAT route (1, NO admin auth):**
- `POST /api/v1/public/csat` — body: `{ ticketId, score (1-5), comment? }`. Updates `SupportTicket.csatScore`. (This is a public route because the tenant receives the CSAT link in an email — no admin JWT.)

**Billing routes (10):**
- `GET /api/v1/admin/billing/subscriptions?planTier=&status=&mrrMin=&mrrMax=&trialEndsAtFrom=&dunningStatus=&limit=50&offset=0` — list.
- `GET /api/v1/admin/billing/subscriptions/[id]` — detail.
- `POST /api/v1/admin/billing/subscriptions/[id]/change-plan` — body: `{ newPlanTier, prorate }`.
- `POST /api/v1/admin/billing/subscriptions/[id]/cancel` — body: `{ reason, immediate }`.
- `POST /api/v1/admin/billing/refunds` — body: `{ subscriptionId, amount, reason, razorpayPaymentId }`.
- `POST /api/v1/admin/billing/refunds/[id]/approve` — super_admin approves.
- `POST /api/v1/admin/billing/credits` — body: `{ subscriptionId, amount, reason, expiryDays? }`.
- `POST /api/v1/admin/billing/credits/[id]/approve` — super_admin approves.
- `POST /api/v1/admin/billing/invoices/[id]/waive` — super_admin waives.
- `POST /api/v1/admin/billing/subscriptions/[id]/extend-trial` — body: `{ extensionDays, reason }`.
- `POST /api/v1/admin/billing/reconciliation` — body: `{ month, csvData }` (admin uploads Razorpay settlements CSV).
- `POST /api/v1/admin/billing/gst-invoice` — body: `{ subscriptionId }`.
- `GET /api/v1/admin/billing/dunning` — list past_due subscriptions.
- `GET /api/v1/admin/billing/add-ons` — list add-on catalog.
- `POST /api/v1/admin/billing/add-ons` — create (super_admin only).

**Onboarding routes (4):**
- `GET /api/v1/admin/onboarding/list?businessType=&completionPctMin=&completionPctMax=&signupDateFrom=&assignedSpecialistId=&limit=50&offset=0` — list.
- `GET /api/v1/admin/onboarding/[tenantId]` — detail.
- `POST /api/v1/admin/onboarding/[tenantId]/assign` — body: `{ specialistId }`.
- `POST /api/v1/admin/onboarding/[tenantId]/remind` — body: `{ channel: "email"|"whatsapp" }`.
- `POST /api/v1/admin/onboarding/[tenantId]/log-call` — body: `{ outcome, notes }`.
- `POST /api/v1/admin/onboarding/[tenantId]/complete-step` — body: `{ step (1-5), consent }`.
- `GET /api/v1/admin/onboarding/analytics?fromDate=&toDate=&businessType=` — funnel analytics.

**Compliance routes (8):**
- `GET /api/v1/admin/compliance/dsar?status=&type=&dueByFrom=&dueByTo=&limit=50&offset=0` — list.
- `POST /api/v1/admin/compliance/dsar/[id]/process` — body: `{ action: "export"|"deletion"|"correction" }`.
- `POST /api/v1/admin/compliance/data-export` — body: `{ tenantId }` (start data export).
- `POST /api/v1/admin/compliance/data-deletion` — body: `{ tenantId, reason }` (soft delete + 30-day grace).
- `POST /api/v1/admin/compliance/data-deletion/[id]/execute` — hard delete (after grace — super_admin only).
- `POST /api/v1/admin/compliance/data-deletion/[id]/cancel` — cancel deletion (within grace).
- `GET /api/v1/admin/compliance/gst-returns?period=` — get GST returns for a period.
- `POST /api/v1/admin/compliance/gst-returns/[type]/generate` — body: `{ period }` (type: gstr1|gstr3b|gstr9).
- `GET /api/v1/admin/compliance/cert-in?fromDate=&toDate=&severity=&status=` — list incidents.
- `GET /api/v1/admin/compliance/rbi-refund-tat?fromDate=&toDate=&breached=` — RBI refund TAT.
- `GET /api/v1/admin/compliance/trai-dlt` — TRAI DLT compliance.
- `POST /api/v1/admin/compliance/breach-notification` — body: `{ title, description, affectedTenants, severity }` (DPDP 72-hour).
- `POST /api/v1/admin/compliance/retention/enforce` — manually trigger retention policy (super_admin only).

**Impersonation routes (2):**
- `POST /api/v1/admin/impersonation/start` — body: `{ tenantId, reason, durationMinutes, writeMode }` (Phase 1 created the route; Phase 2 adds read-only enforcement + write-mode approval).
- `POST /api/v1/admin/impersonation/[sessionId]/end` — end session (Phase 1 created; Phase 2 adds tenant notification).
- `GET /api/v1/admin/impersonation/active` — list active impersonations (super_admin only).
- `POST /api/v1/admin/impersonation/[sessionId]/force-end` — super_admin force-end.

### Step 2.4 — Create 9 admin UI pages

- `src/app/admin/support/page.tsx` — support ticket inbox. Kanban view (New → Open → Pending → Resolved → Closed). Filter by priority + category + assignedTo + SLA breached. Click ticket → `/admin/support/[id]`.
- `src/app/admin/support/[id]/page.tsx` — ticket detail. Conversation thread + internal notes + canned responses + tenant context + SLA timer + actions (assign, resolve, escalate).
- `src/app/admin/billing/page.tsx` — billing dashboard. MRR, failed payments, dunning queue, refund queue, credit queue, reconciliation status.
- `src/app/admin/billing/subscriptions/[id]/page.tsx` — subscription detail. Plan + add-ons + payment history + upcoming invoice + dunning + actions (change plan, cancel, refund, credit, waive, extend trial).
- `src/app/admin/billing/refunds/page.tsx` — refund approval queue. List of `BillingAdjustment` where `type = "refund"` + `status = "pending"`. Approve/reject buttons.
- `src/app/admin/billing/reconciliation/page.tsx` — payout reconciliation. Upload Razorpay CSV + match + discrepancies.
- `src/app/admin/onboarding/page.tsx` — onboarding list. Tenants with completion % + assigned specialist + last activity.
- `src/app/admin/onboarding/[tenantId]/page.tsx` — onboarding detail. 5-step checklist + actions (assign, remind, call, complete-on-behalf).
- `src/app/admin/compliance/page.tsx` — compliance dashboard. DSAR queue + GST status + CERT-In status + RBI refund TAT + TRAI DLT.
- `src/app/admin/compliance/dsar/[id]/page.tsx` — DSAR detail. Process export/deletion/correction.

Use the same shadcn/ui + Tailwind + api-client + toast + recharts patterns from Phase 1.

### Step 2.5 — Add cron jobs for SLA + dunning + retention + CSAT

Edit `/home/z/my-project/src/lib/cron-jobs.ts` (or create if not exists). Add:
- Every 5 min: `support-ticket-service.slaCheck()`.
- Daily 10 AM: `support-ticket-service.csatCheck()`.
- Daily 9 AM: `billing-service.dunningManagement()`.
- Daily 2 AM: `compliance-service.enforceRetentionPolicy()`.
- Daily 8 AM: onboarding reminders (call `onboarding-service.sendReminder` for tenants stuck > 24h/48h/72h).

Add these to the existing cron scheduler (the `/api/v1/scheduler?cron=1` route that already runs coaching proactive triggers).

### Step 2.6 — Write 5 test files (~200 assertions)

1. **`tests/admin-support-ticket.test.ts`** (~45 assertions):
   - `createTicket` — auto-classify category (keyword detection), auto-set priority, auto-assign (round-robin), SLA timers set. Audit log created.
   - `addMessage` — first admin message sets `firstResponseAt`. Internal note is private.
   - `assignTicket` — re-assign. Audit log.
   - `resolveTicket` — status → resolved, `resolvedAt` set, CSAT triggered. Audit log.
   - `escalateTicket` — status → pending, Slack message sent (mock), GitHub issue created (mock). Audit log.
   - `slaCheck` — breaches detected for tickets past SLA. SystemAlert created.
   - `autoAssign` — round-robin assigns to available agent with fewest open tickets.
   - `csatCheck` — CSAT survey sent 24h after resolution. `csatScore` updated on response.
   - `getCannedResponses` + `createCannedResponse` — CRUD.
   - `linkTicketToKb` — link works.
   - `ticketAnalytics` — avg response time, avg resolution time, CSAT, tickets per agent, SLA breach rate.

2. **`tests/admin-billing.test.ts`** (~45 assertions):
   - `listSubscriptions` — paginated, filters work.
   - `getSubscriptionDetail` — all fields present.
   - `changePlan` with prorate — credit note + additional invoice created. Without prorate — just update.
   - `cancelSubscription` immediate — status → cancelled. End-of-period — `cancelAtPeriodEnd = true`.
   - `issueRefund` ≤ ₹10K — auto-approved + executed (mock Razorpay refund). Credit note created. `UniversalPayment.status = "refunded"`.
   - `issueRefund` > ₹10K — status → pending. `approveRefund` (super_admin) → executed.
   - `issueCredit` ≤ ₹10K — auto-approved. Credit invoice created. `approveCredit` for > ₹10K.
   - `waiveInvoice` — super_admin only. `UniversalInvoice.status = "waived"`.
   - `extendTrial` ≤ 14 days — auto-approved. > 14 days — super_admin approval.
   - `reconcilePayouts` — matched count, missing in Razorpay, missing in MindStack, amount mismatch.
   - `generateGstInvoice` — HSN 998314, GST split (CGST+SGST intra-state, IGST inter-state), PDF generated.
   - `dunningManagement` — past_due subscriptions retried. After 14 days, cancelled.
   - `addOnCatalogCreate` — super_admin only. Audit log.

3. **`tests/admin-onboarding.test.ts`** (~35 assertions):
   - `listOnboardingTenants` — paginated, filters work, completion % computed correctly.
   - `getOnboardingDetail` — all 5 steps + assigned specialist + last activity.
   - `assignSpecialist` — update works. Audit log.
   - `sendReminder` email — email queued (mock). `lastReminderSentAt` updated. Audit log.
   - `sendReminder` whatsapp — WhatsApp sent (mock). Audit log.
   - `logCall` — `lastCallAt` + `lastCallNotes` updated. Audit log.
   - `completeStepOnBehalf` without consent — throws. With consent — step completed. All 5 done → `profileComplete = true`. Audit log.
   - `funnelAnalytics` — step counts, completion rates, avg time per step, drop-off points.

4. **`tests/admin-compliance.test.ts`** (~45 assertions):
   - `listDsars` — paginated, `dueBy` computed (requestedAt + 30 days). Filters work.
   - `processExport` — all ~50 tenant models gathered. Zip created. Download URL generated (7-day expiry). `DataExportRequest` created. `CustomerDataRequest.status = "ready"`. Audit log.
   - `processDeletion` — requires prior export. `DataDeletionRequest` created with `graceEndsAt = now + 30 days`. `Tenant.status = "pending_deletion"`. Audit log.
   - `cancelDeletion` — within grace, status → cancelled, `Tenant.status = "active"`. Audit log.
   - Hard delete (after grace) — cascade across all models with `tenantId`. `DataDeletionRequest.status = "executed"`. Deletion certificate generated. Audit log.
   - `getGstReturns` — GSTR-1, GSTR-3B, GSTR-9 generated from `UniversalInvoice`.
   - `generateGstReturn` — `ComplianceReport` created. Audit log.
   - `getCertInIncidents` — 6-hour timer enforced. Breached if > 6 hours + not reported.
   - `getRbiRefundTat` — TAT computed. Breached if > 7 working days.
   - `getTraiDltCompliance` — unregistered templates flagged. NDNC scrubbing checked. Time window checked.
   - `enforceRetentionPolicy` — rows older than 7 years (financial) / 3 years (general) deleted.
   - `breachNotification` — `Incident` + `ComplianceReport` created. 72-hour timer started. DPB + Data Principals email templates generated. Audit log.

5. **`tests/admin-impersonation.test.ts`** (~30 assertions):
   - `startImpersonation` read-only — JWT with `writeMode = false`. All GET requests allowed. POST/PATCH/DELETE blocked with 403.
   - `startImpersonation` write mode (super_admin) — JWT with `writeMode = true`. All methods allowed. Every action audit-logged as `impersonated_action`.
   - `startImpersonation` write mode (support_agent) — requires super_admin approval. `BulkOperation`-style approval record created. Super_admin approves → write mode activated.
   - `endImpersonation` — session `isActive = false`. Tenant email sent (mock). Audit log.
   - `getActiveImpersonations` — super_admin sees all. Other roles see only their own.
   - `forceEndImpersonation` — super_admin force-ends. Audit log.
   - JWT expiry — after `expiresAt`, all requests blocked.

### Step 2.7 — Phase 2 acceptance

```bash
cd /home/z/my-project
bun run db:push                                  # 1. Schema unchanged (Phase 1 models) — verify
bun run lint                                     # 2. Lint 0 errors
bun tests/admin-support-ticket.test.ts           # 3. Tests pass
bun tests/admin-billing.test.ts
bun tests/admin-onboarding.test.ts
bun tests/admin-compliance.test.ts
bun tests/admin-impersonation.test.ts
bun run dev &                                    # 4. Dev server compiles
sleep 10
# 5. Login as admin → /admin → navigate to Support → inbox loads
# 6. Create a ticket → assign → resolve → CSAT triggered
# 7. Navigate to Billing → subscriptions list → change plan with prorate
# 8. Issue a refund > ₹10K → super_admin approves → executed
# 9. Navigate to Onboarding → list → send reminder
# 10. Navigate to Compliance → DSAR queue → process export → download URL generated
# 11. Impersonation: start read-only → POST blocked with 403
# 12. Impersonation: start write mode (super_admin) → POST allowed + audit-logged
# 13. End impersonation → tenant email sent
```

### Step 2.8 — Deliverables + worklog

Save implementation report to `/home/z/my-project/backups/ADMIN-PANEL-20261012/PHASE2-IMPLEMENTATION/IMPLEMENTATION-REPORT.md`. Append worklog entry `ADMIN-PANEL-PHASE2-IMPL-20261012`. Commit: `Admin Panel Phase 2 — Support + Billing + Onboarding + Compliance + Impersonation: 5 lib files + 32 API routes + 9 UI pages + 5 test files (~200 assertions)`.

---

## CRITICAL — DO NOT

- DO NOT modify the Phase 1 lib files (`auth-service.ts`, `rbac-service.ts`, `audit-log-service.ts`, `tenant-service.ts`, `team-service.ts`) — extend them only if absolutely necessary (e.g. adding a new export to `tenant-service.ts` for onboarding use).
- DO NOT break the Phase 1 tests — re-run all 6 Phase 1 tests after Phase 2 to verify no regression.
- DO NOT skip the RBAC enforcement — every Phase 2 route MUST call `assertCanAccess`.
- DO NOT skip the audit log — every write action MUST call `writeAdminAuditLog`.
- DO NOT skip the SLA / dunning / retention / CSAT cron jobs — they're mandatory for compliance.
- DO NOT skip the 2FA requirement for billing_agent (refund > ₹10K requires 2FA-verified session).
- DO NOT actually call Razorpay refund API in tests — mock it (test mode).
- DO NOT actually send emails/WhatsApp in tests — mock them (dev mode).
- DO NOT use `bun run build`.

---

## NEXT PHASE HANDOFF

After Phase 2 completes, Phase 3 (AI Employee + Copilot Tool + ASSET + Feature Flags) builds on:
- The `AdminUser` + `AdminAuditLog` + `getAdminAuthContext` + `assertCanAccess` + `writeAdminAuditLog` foundation (Phase 1).
- The support ticket + billing + onboarding + compliance + impersonation services (Phase 2).
- Phase 3 adds AI governance (AI Employee admin + Copilot tool catalogue admin + ASSET promo compliance + feature flag management).

Phase 3 starts by reading the worklog entry `ADMIN-PANEL-PHASE2-IMPL-20261012` + the PRD §5 Phase 3.
