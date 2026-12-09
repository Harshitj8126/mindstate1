# ADMIN-PANEL — PHASE 1 — FOUNDATION + SUPER ADMIN DASHBOARD — IMPLEMENTATION PROMPT

> **Self-contained implementation prompt for Phase 1 of the MindStack AI Admin Panel.**
> **Phase 1 builds the FOUNDATION: 25 new `Admin*` Prisma models + admin auth (separate JWT + 2FA + RBAC + IP allowlist) + super admin dashboard + tenant management + team management + audit log.**
> **Estimated LOC: ~6,000. Estimated effort: 6-8 weeks.**
> **Phase 1 MUST complete before Phase 2 starts — Phase 2/3/4 depend on the auth + RBAC + audit-log foundation laid here.**

---

## MISSION

Implement Phase 1 of the MindStack AI Admin Panel PRD (`/home/z/my-project/backups/ADMIN-PANEL-20261012/PRD-v1.md` §5 Phase 1). Build the foundation: 25 new `Admin*` Prisma models, a separate admin authentication system (distinct from tenant auth), granular RBAC enforcement, a super admin dashboard, tenant management UI + APIs, team management UI + APIs, and a comprehensive audit log. After Phase 1, the MindStack team can log in to `/admin`, see the platform-wide dashboard, manage tenants, manage their own team, and every admin action is audit-logged.

---

## CONTEXT — Files to read FIRST (mandatory)

Before writing any code, read these files to understand the existing codebase + the PRD:

1. **`/home/z/my-project/backups/ADMIN-PANEL-20261012/PRD-v1.md`** — the authoritative spec. Read:
   - §2 Target Users (6 admin personas — Rohan super_admin, Priya support_agent, Vikram billing_agent, Anjali onboarding_specialist, Suresh compliance_officer, Karan engineering)
   - §3.1 Super Admin Dashboard (10 features + acceptance criteria)
   - §3.2 Tenant Management (8 features + acceptance criteria)
   - §3.3 Team Management (9 features + acceptance criteria)
   - §3.10 Audit Log + Security (7 features + acceptance criteria)
   - §4.1 New Prisma models (25 new `Admin*` models — full field lists)
   - §4.2 API routes (Phase 1 routes: Auth 5, Super admin dashboard 6, Tenants 10, Team 8, Audit log 3)
   - §4.3 Lib files (Phase 1 lib files: auth-service, rbac-service, audit-log-service, tenant-service, team-service)
   - §4.4 UI — admin route group (Phase 1 pages: layout, login, 2fa, dashboard, tenants list, tenant detail, team, audit-log)
   - §4.5 RBAC matrix (7 roles × 19 sections — must be enforced by `rbac-service.ts`)
   - §4.6 Multi-tenant data isolation (separate AdminUser vs tenant User, separate JWT, PII access log, masked PII)
   - §4.7 Security (password policy, 2FA, session timeout, IP allowlist, rate limiting, API keys, encryption)

2. **`/home/z/my-project/backups/ADMIN-PANEL-20261012/INVENTORY.md`** — full codebase inventory. Read:
   - §3.1 Existing 17 admin routes (these MUST be preserved — extend, don't replace)
   - §3.2 admin-tab.tsx (3,289 lines — read the structure; we're replacing it but keeping the existing routes working in parallel until Phase 4)
   - §3.3 Admin-relevant Prisma models (TeamInvite, FeatureFlag, TenantPaymentConfig, AnalyticsEvent, AiActionProposal, AiActionLog, CopilotLearningPair, CopilotTenantBudget, CopilotTenantSkillMemory, TenantToolOverride, CopilotCapabilityEdge, User, Subscription)
   - §4 Team + RBAC inventory (User.role, User.scope, existing role checks across 46 files, UserScope checks across 12 files)
   - §5 Billing inventory (Subscription model, plan tiers, Razorpay routes)

3. **`/home/z/my-project/backups/ADMIN-PANEL-20261012/RESEARCH.md`** — industry research. Read:
   - §1.1 Stripe Dashboard + Connect (impersonation pattern, restricted keys for agents)
   - §1.7 Slack Admin (system roles assignable in any combination)
   - §1.8 Amplitude Admin (3-layer RBAC: Roles → Permissions → Actions)
   - §1.10 AWS Console (IAM roles + policies + permission boundaries)
   - §3.3 Multi-tenant RBAC (AWS IAM vs Stripe Connect vs Vercel — adopt the hybrid pattern)
   - §3.4 Audit log best practices (what to log, retention 7 years financial / 3 years general, immutable storage, hash chaining)

4. **`/home/z/my-project/prisma/schema.prisma`** — existing schema (411 models). Verify:
   - `User` model fields (id, tenantId, email, hashedPassword, name, role, scope, availability, tokensInvalidAt, isActive)
   - `Tenant` model fields (id, name, businessType, planTier, status, profileComplete, assetPromoTrusted, assetPromoSuspended, subType, customSector)
   - `Subscription` model (for MRR/ARR calculation in super admin dashboard)
   - `AnalyticsEvent` model (for audit log + dashboard metrics)
   - `AiActionProposal` + `AiActionLog` models (for AI cost + ROI in dashboard)
   - `CopilotTenantBudget` model (for AI budget in tenant detail)
   - `FeatureFlag` model (for tenant feature flags — Phase 3 builds the UI; Phase 1 just adds the model reference)

5. **`/home/z/my-project/src/lib/auth.ts`** — existing `signToken`, `verifyToken`, `hashPassword`. REUSE these (don't reinvent). Admin JWT uses the same `SECRET` but with a distinct payload shape (`role: "super_admin"|...` + `scope` + `isAdmin: true`).

6. **`/home/z/my-project/src/lib/api-helpers.ts`** — existing `getAuthContext`, `json`, `errorResponse`, `logEvent`. Phase 1 adds a parallel `getAdminAuthContext` for admin routes.

7. **`/home/z/my-project/src/app/api/v1/admin/`** — existing 17 admin routes. Read each route.ts to understand the existing pattern. Phase 1 EXTENDS this directory with new routes — do NOT modify existing routes (they keep working for the tenant owner-only admin-tab.tsx until Phase 4 deprecates it).

---

## PHASE 1 — STEP-BY-STEP IMPLEMENTATION

### Step 1.1 — Add 25 new `Admin*` Prisma models

Edit `/home/z/my-project/prisma/schema.prisma`. Insert ALL 25 new models from PRD §4.1 (lines 1108-1505). The models are:

1. `AdminUser` — MindStack internal team member (separate from tenant `User`). Fields: id, email, hashedPassword, name, role, scope (JSON), isActive, lastLogin, tokensInvalidAt, twoFactorSecret, twoFactorEnabled, preferredLocale, invitedBy, invitedAt, createdAt, updatedAt. Relations: auditLogs, supportTickets (assignedTo), impersonations, apiKeys, notifications, bulkOps, kbArticles (lastEditedBy), cannedResponses. Indexes: `[role, isActive]`, `[lastLogin]`.

2. `AdminRole` — RBAC role definition. Fields: id, name (unique), description, permissions (JSON: section → read|write|none), isDefault, createdAt, updatedAt. Index: `[name]`.

3. `AdminPermission` — granular permission (e.g. `tenant.suspend`, `refund.issue`). Fields: id, slug (unique), name, description, category, createdAt. Index: `[category]`.

4. `AdminAuditLog` — every admin action. Fields: id, adminUserId, actionType, targetType, targetId, reason, metadata (JSON), ip, userAgent, createdAt. Relations: adminUser. Indexes: `[adminUserId, createdAt]`, `[actionType, createdAt]`, `[targetType, targetId]`.

5. `SupportTicket` — tenant support ticket. Fields: id, tenantId, subject, body, category, priority, status, assignedToId, slaResponseBy, slaResolveBy, firstResponseAt, resolvedAt, csatScore, source, tagsJson, createdAt, updatedAt. Relations: assignedTo, messages. Indexes: `[tenantId, status]`, `[assignedToId, status]`, `[priority, createdAt]`, `[slaResponseBy]`, `[slaResolveBy]`.

6. `SupportTicketMessage` — ticket conversation. Fields: id, ticketId, fromAdminId, fromTenantUserId, body, attachmentsJson, isInternal, createdAt. Relations: ticket. Index: `[ticketId, createdAt]`.

7. `FeatureFlagOverride` — per-tenant flag override. Fields: id, flagSlug, tenantId, enabled, reason, createdBy, createdAt, updatedAt. Unique: `[flagSlug, tenantId]`. Index: `[tenantId]`.

8. `ImpersonationSession` — active impersonation. Fields: id, adminUserId, tenantId, reason, jwt, expiresAt, writeMode, isActive, terminatedAt, terminatedBy, createdAt. Relations: adminUser. Indexes: `[adminUserId, createdAt]`, `[tenantId, isActive]`, `[expiresAt]`.

9. `ComplianceReport` — DPDP/GST/CERT-In reports. Fields: id, type, period, status, fileUrl, createdBy, createdAt, updatedAt. Index: `[type, period]`.

10. `BillingAdjustment` — refund/credit/prorate. Fields: id, tenantId, type, amountPaise, reason, status, approvedBy, approvedAt, executedAt, createdAt, updatedAt. Indexes: `[tenantId, status]`, `[type, createdAt]`.

11. `TenantHealthMetric` — periodic tenant health snapshot. Fields: id, tenantId, snapshotAt, queryVolume24h, errorRate24h, aiCost24hInr, lastLogin, integrationStatus (JSON), onboardingCompletion, createdAt. Index: `[tenantId, snapshotAt]`.

12. `SystemAlert` — platform health alert. Fields: id, alertType, severity, title, body, status, acknowledgedBy, acknowledgedAt, resolvedAt, metadata (JSON), createdAt. Indexes: `[status, severity, createdAt]`, `[alertType, createdAt]`.

13. `AdminNotification` — per-admin notification. Fields: id, adminUserId, type, title, body, isRead, actionUrl, createdAt. Relations: adminUser. Index: `[adminUserId, isRead, createdAt]`.

14. `OnboardingChecklist` — tenant onboarding state. Fields: id, tenantId (unique), step1Named, step2Uploaded, step3Whatsapp, step4Widget, step5Test, completedAt, assignedSpecialistId, lastActivityAt, lastReminderSentAt, lastCallAt, lastCallNotes, createdAt, updatedAt. Indexes: `[assignedSpecialistId]`, `[lastActivityAt]`.

15. `DataExportRequest` — DPDP data export. Fields: id, tenantId, status, downloadUrl, expiresAt, requestedBy, createdAt, updatedAt. Index: `[tenantId, status]`.

16. `DataDeletionRequest` — DPDP deletion. Fields: id, tenantId, status, graceEndsAt, executedAt, requestedBy, createdAt, updatedAt. Index: `[tenantId, status]`.

17. `AdminApiKey` — admin API key. Fields: id, adminUserId, name, keyHash, scopes (JSON), lastUsedAt, expiresAt, isActive, createdAt. Relations: adminUser. Index: `[adminUserId, isActive]`.

18. `Reseller` — white-label reseller. Fields: id, name, logoUrl, primaryColor, secondaryColor, accentColor, customDomain, revenueSharePercent, contactName, contactEmail, contactPhone, status, createdAt, updatedAt. Relations: tenants. Index: `[status]`.

19. `ResellerTenant` — link tenant to reseller. Fields: id, resellerId, tenantId, createdAt. Relations: reseller. Unique: `[resellerId, tenantId]`. Index: `[tenantId]`.

20. `ScheduledReport` — recurring report. Fields: id, name, description, schedule (cron), recipients (JSON), format, reportType, filters (JSON), lastRunAt, nextRunAt, isActive, createdBy, createdAt, updatedAt. Index: `[isActive, nextRunAt]`.

21. `Incident` — platform incident. Fields: id, title, severity, status, impact (JSON), postMortemUrl, certInReported, certInReportedAt, createdAt, resolvedAt. Indexes: `[status, severity]`, `[createdAt]`.

22. `IntegrationHealth` — per-integration health log. Fields: id, integration (unique), status, lastCheckAt, lastError, uptime24h, uptime7d, createdAt, updatedAt. Unique: `[integration]`.

23. `BulkOperation` — bulk action log. Fields: id, adminUserId, operationType, targetCount, successCount, failureCount, status, results (JSON), dryRun, createdAt, updatedAt. Relations: adminUser. Indexes: `[adminUserId, status]`, `[status, createdAt]`.

24. `KnowledgeArticle` — internal KB. Fields: id, title, body, category, tagsJson, slug (unique), version, lastEditedById, lastEditedAt, createdAt, updatedAt. Relations: lastEditedBy. Indexes: `[category, updatedAt]`, `[slug]`.

25. `CannedResponse` — templated support reply. Fields: id, title, body, category, createdById, createdAt, updatedAt. Relations: createdBy. Index: `[category]`.

**IMPORTANT:** Phase 1 creates ALL 25 models even though Phase 2/3/4 will populate them. This is because:
- Prisma requires all relations to be defined together (e.g. `AdminUser` has relations to `SupportTicket`, `ImpersonationSession`, `KnowledgeArticle`, etc. — all must exist).
- `db:push` is one atomic operation — easier to do all 25 at once.
- Future phases just add data, not schema changes.

**After adding the models, also add reverse relations on `AdminUser` for `auditLogs`, `supportTickets` (assignedTo), `impersonations`, `apiKeys`, `notifications`, `bulkOps`, `kbArticles` (lastEditedBy), `cannedResponses` (createdBy).**

Run `bun run db:push` — must succeed with 0 errors.

### Step 1.2 — Create 5 lib files under `src/lib/admin/`

#### 1.2.1 — `src/lib/admin/auth-service.ts` (~250 LOC)

Exports:
- `hashAdminPassword(password: string): string` — reuse `hashPassword` from `src/lib/auth.ts` (salted SHA-256).
- `verifyAdminPassword(password: string, hashedPassword: string): boolean` — reuse `verifyPassword` from `src/lib/auth.ts`.
- `signAdminJwt(payload: { adminUserId: string, role: string, scope: any, exp?: number }): string` — uses `signToken` from `src/lib/auth.ts` with `SECRET` + 8-hour expiry + `isAdmin: true` flag in payload.
- `verifyAdminJwt(token: string): { adminUserId, role, scope, isAdmin } | null` — uses `verifyToken`. Returns null if expired, invalid, or `isAdmin !== true`.
- `signAdminRefreshToken(adminUserId: string): string` — 7-day refresh token.
- `verifyAdminRefreshToken(token: string): { adminUserId } | null`.
- `generateTwoFactorSecret(): { secret: string, qrCodeUrl: string }` — TOTP secret (base32) + QR code URL for Google Authenticator. Use the `otplib` library (install: `bun add otplib`).
- `verifyTwoFactorToken(secret: string, token: string): boolean` — TOTP verification.
- `enforcePasswordPolicy(password: string): { valid: boolean, errors: string[] }` — min 12 chars + 1 uppercase + 1 number + 1 symbol. Optionally check HaveIBeenPwned API (skip in dev).
- `checkIpAllowlist(adminUser: AdminUser, ip: string): boolean` — if `adminUser.scope.ipAllowlist` is set + non-empty, check if `ip` is in the list. If empty/unset, allow all.
- `getSessionTimeout(): { activeMs: number, idleMs: number }` — active 8 hours, idle 30 min.
- `revokeAllAdminSessions(adminUserId: string): Promise<void>` — sets `AdminUser.tokensInvalidAt = now`. All JWTs issued before this timestamp become invalid.

#### 1.2.2 — `src/lib/admin/rbac-service.ts` (~200 LOC)

Exports:
- `canAccess(adminUser: AdminUser, section: string, level: "read"|"write"): boolean` — the core permission check. Implementation:
  1. If `adminUser.role === "super_admin"`, return true (full access).
  2. Look up `AdminRole` by `name = adminUser.role`. Get `permissions` (JSON: section → read|write|none).
  3. If `permissions[section] === level` or `permissions[section] === "write"` (when level is "read"), return true.
  4. Else return false.
- `getEffectivePermissions(adminUser: AdminUser): Record<string, "read"|"write"|"none">` — returns the full permission map for the admin (for UI to render/hide sections).
- `assertCanAccess(adminUser: AdminUser, section: string, level: "read"|"write"): void` — throws `Error("Permission denied")` if `!canAccess`. Used in route handlers.
- `getSectionsForRole(role: string): string[]` — returns the list of sections the role can access (for UI sidebar rendering).
- `SECTIONS` constant — array of all 19 admin sections: `["dashboard", "tenants", "team", "support", "billing", "ai_employees", "copilot_tools", "asset_promos", "feature_flags", "audit_log", "impersonation", "analytics", "integrations", "onboarding", "compliance", "notifications", "white_label", "bulk", "kb", "reports", "incidents", "settings"]`.
- `ROLES` constant — array of all 7 roles: `["super_admin", "admin", "support_agent", "billing_agent", "onboarding_specialist", "compliance_officer", "engineering"]`.
- `RBAC_MATRIX` constant — the full 7 × 19 matrix from PRD §4.5, encoded as `{ [role]: { [section]: "read"|"write"|"none" } }`.
- `seedDefaultRoles(): Promise<void>` — idempotent seed. For each role in `ROLES`, create `AdminRole` row with `permissions = RBAC_MATRIX[role]`. Called once at app startup or via a seed script.

#### 1.2.3 — `src/lib/admin/audit-log-service.ts` (~150 LOC)

Exports:
- `writeAdminAuditLog(params: { adminUserId: string, actionType: string, targetType: string, targetId?: string, reason?: string, metadata?: any, ip?: string, userAgent?: string }): Promise<AdminAuditLog>` — creates an `AdminAuditLog` row. Called by EVERY admin route handler after a successful action.
- `queryAdminAuditLog(filters: { adminUserId?: string, actionType?: string, targetType?: string, targetId?: string, fromDate?: Date, toDate?: Date, ip?: string }, pagination: { limit: number, offset: number }): Promise<{ rows: AdminAuditLog[], total: number }>` — paginated query with filters.
- `exportAuditLog(filters: same as query): Promise<string>` — returns CSV string. For large exports (> 10K rows), make it async + write to a temp file + return a download URL.
- `logPiiAccess(params: { adminUserId: string, tenantId: string, fields: string[], reason: string, ip?: string }): Promise<void>` — creates an `AdminAuditLog` row with `actionType = "pii_access"`. Called when an admin views tenant PII (phone, email, parentPhone, GSTIN, PAN).
- `getPiiAccessLog(filters: { adminUserId?: string, tenantId?: string, fromDate?: Date, toDate?: Date }, pagination): Promise<{ rows, total }>` — paginated PII access log.
- `enforceRetentionPolicy(): Promise<void>` — cron job (daily). Delete `AdminAuditLog` rows older than 7 years for financial actions (actionType in `["refund_issue", "credit_issue", "waive_invoice", "plan_change"]`) and 3 years for all others. Use `db.adminAuditLog.deleteMany({ where: { createdAt: { lt: cutoffDate }, actionType: ... } })`.

#### 1.2.4 — `src/lib/admin/tenant-service.ts` (~400 LOC)

Exports:
- `listTenants(filters: { businessType?, planTier?, status?, profileComplete?, signupDateFrom?, signupDateTo?, lastLoginFrom?, lastLoginTo?, search? }, pagination: { limit, offset }): Promise<{ rows, total }>` — paginated list. `search` matches name, email, phone, city, GSTIN (use `OR` with `contains`).
- `getTenant(tenantId: string): Promise<TenantDetail>` — full detail with: business info, plan + usage (queryCountMonth vs queryLimit, etc.), team members (User rows), integrations (Razorpay via TenantPaymentConfig, WhatsApp via Channel, etc.), AI Employees (R1-R7 active status), ASSET promotions, support tickets, audit log (last 10).
- `suspendTenant(adminUserId: string, tenantId: string, reason: string, ip?: string, userAgent?: string): Promise<void>` — sets `Tenant.status = "suspended"`. Calls `writeAdminAuditLog({ actionType: "tenant_suspend", targetType: "tenant", targetId: tenantId, reason })`. Sends email + WhatsApp to tenant's owner. Throws if tenant already suspended.
- `reactivateTenant(adminUserId: string, tenantId: string, reason: string, ...): Promise<void>` — sets `Tenant.status = "active"`. Audit log. Email to owner.
- `cancelTenant(adminUserId: string, tenantId: string, reason: string, retentionDays: number, ...): Promise<void>` — sets `Tenant.status = "cancelled"`. Creates a `ScheduledJob` (or uses a cron) to auto-delete after `retentionDays`. Audit log. Email to owner.
- `deleteTenant(adminUserId: string, tenantId: string, reason: string, ...): Promise<void>` — DPDP-compliant delete. Requires `DataExportRequest` completed first (mandatory data export). Creates `DataDeletionRequest` with `graceEndsAt = now + 30 days`. After grace, cascade delete across all 411 models scoped by `tenantId`. Audit log. Email to owner + compliance officer. **Note:** the actual cascade delete is implemented in Phase 2 (compliance-service). Phase 1 just creates the `DataDeletionRequest` + schedules the cron.
- `getTenantHealth(tenantId: string): Promise<TenantHealthMetric[]>` — last 30 days of `TenantHealthMetric` rows (sparkline data). If no rows, compute on-the-fly from `AnalyticsEvent` (slower).
- `impersonateTenant(adminUserId: string, tenantId: string, reason: string, durationMinutes: number, writeMode: boolean, ...): Promise<{ jwt: string, expiresAt: Date }>` — creates `ImpersonationSession` + generates time-limited JWT (max 60 min) with `impersonatedBy`, `tenantId`, `writeMode`, `exp`. Audit log. **Note:** full impersonation flow (read-only enforcement, tenant notification) is implemented in Phase 2. Phase 1 just creates the session + JWT.
- `endImpersonation(impersonationSessionId: string, terminatedByAdminUserId: string, ...): Promise<void>` — sets `ImpersonationSession.isActive = false`, `terminatedAt = now`, `terminatedBy`. Audit log.
- `getTenantFeatureFlags(tenantId: string): Promise<FeatureFlagOverride[]>` — list of per-tenant flag overrides.
- `createTenantFeatureFlagOverride(adminUserId: string, tenantId: string, flagSlug: string, enabled: boolean, reason: string, ...): Promise<FeatureFlagOverride>` — create override. Audit log.
- `updateTenantAiBudget(adminUserId: string, tenantId: string, budgetInr: number, remainingBudgetInr: number, overBudgetAction: "warn"|"block"|"upgrade", ...): Promise<void>` — update `CopilotTenantBudget`. Audit log.

#### 1.2.5 — `src/lib/admin/team-service.ts` (~300 LOC)

Exports:
- `inviteTeamMember(inviterAdminUserId: string, email: string, role: string, scope: any, personalNote?: string, ...): Promise<TeamInvite>` — creates `TeamInvite` (reuse existing model) with admin-specific fields. Sends invite email. Audit log.
- `acceptInvite(inviteToken: string, password: string, twoFactorSecret: string, twoFactorToken: string): Promise<{ adminUser: AdminUser, jwt: string }>` — validates invite token + password policy + 2FA setup. Creates `AdminUser`. Returns JWT.
- `listTeamMembers(filters: { role?, isActive?, lastLoginFrom?, lastLoginTo? }, pagination): Promise<{ rows, total }>` — paginated list of `AdminUser`.
- `getTeamMember(adminUserId: string): Promise<AdminUser>` — detail.
- `editTeamMember(editorAdminUserId: string, adminUserId: string, patch: { role?, scope?, availability? }, ...): Promise<AdminUser>` — update role/scope/availability. Cannot edit own role (prevent privilege escalation). Cannot deactivate the last super_admin. Audit log.
- `deactivateTeamMember(adminUserId: string, reason: string, ...): Promise<void>` — sets `AdminUser.isActive = false` + `tokensInvalidAt = now`. Audit log. Email to the deactivated member.
- `revokeAllSessions(adminUserId: string, ...): Promise<void>` — sets `AdminUser.tokensInvalidAt = now`. All JWTs issued before this timestamp become invalid. Audit log.
- `listTeamActivity(filters: { adminUserId?, actionType?, fromDate?, toDate? }, pagination): Promise<{ rows, total }>` — alias for `queryAdminAuditLog` filtered to team management actions (invite, role_change, deactivate, session_revoke).

### Step 1.3 — Create admin auth helper in api-helpers

Edit `/home/z/my-project/src/lib/api-helpers.ts`. Add:

```typescript
export interface AdminAuthContext {
  adminUser: {
    id: string
    email: string
    name: string
    role: string // super_admin|admin|support_agent|billing_agent|onboarding_specialist|compliance_officer|engineering
    scope: any
    isActive: boolean
  }
  ip: string
  userAgent: string
}

export async function getAdminAuthContext(req: Request): Promise<AdminAuthContext | null> {
  // Extract JWT from "Authorization: Bearer <jwt>" header
  // Verify via verifyAdminJwt
  // If invalid/expired/tokensInvalidAt > jwt.iat, return null
  // Fetch AdminUser from DB
  // If !isActive, return null
  // Return { adminUser, ip: req.headers.get("x-forwarded-for") || "unknown", userAgent: req.headers.get("user-agent") || "unknown" }
}

export function adminJson(body: unknown, status = 200, headers?: Record<string, string>) {
  // Same as json() but with admin-specific headers (X-Admin-Audit-Id, etc.)
}

export function adminErrorResponse(message: string, status: number, adminCtx?: AdminAuthContext) {
  // Log the error to AdminAuditLog if adminCtx is available
  // Return errorResponse
}
```

### Step 1.4 — Create ~30 new API routes under `/api/v1/admin/`

**IMPORTANT:** All routes use `getAdminAuthContext` (NOT `getAuthContext`). All routes call `assertCanAccess(adminUser, "<section>", "read"|"write")` from `rbac-service`. All routes call `writeAdminAuditLog` after a successful write action.

Pattern for every admin route:
```typescript
import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { writeAdminAuditLog } from "@/lib/admin/audit-log-service"
// ... import the relevant service

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "tenants", "read")  // throws if denied
  // ... call service
  return adminJson({ ... })
}

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "tenants", "write")
  // ... call service
  await writeAdminAuditLog({ adminUserId: ctx.adminUser.id, actionType: "tenant_suspend", targetType: "tenant", targetId, reason, ip: ctx.ip, userAgent: ctx.userAgent })
  return adminJson({ ... })
}
```

**Auth routes (5):**
- `POST /api/v1/admin/auth/login` — body: `{ email, password, twoFactorToken? }`. Returns `{ jwt, refreshToken, adminUser }`. If 2FA enabled, require `twoFactorToken`.
- `POST /api/v1/admin/auth/logout` — invalidates the current session (sets `tokensInvalidAt` for the admin's most recent session). Returns `{ success: true }`.
- `GET /api/v1/admin/auth/me` — returns the current admin user + role + scope + permissions.
- `POST /api/v1/admin/auth/refresh` — body: `{ refreshToken }`. Returns new `{ jwt, refreshToken }`.
- `POST /api/v1/admin/auth/2fa/setup` — body: `{ password }` (re-verify). Returns `{ secret, qrCodeUrl }`. Admin enters the TOTP in Google Authenticator + verifies with a token.

**Super admin dashboard routes (6):**
- `GET /api/v1/admin/dashboard/overview` — returns `{ mrr, arr, churnRate, trialToPaidConversion, activeTenants, queryVolume24h, aiCost24h, errorRate24h, pendingApprovals, integrationStatus }`.
- `GET /api/v1/admin/dashboard/mrr?range=30d` — returns `[{ date, mrr }]` for the chart.
- `GET /api/v1/admin/dashboard/query-volume?range=24h|7d|30d&groupBy=channel` — returns `[{ date, channel, count }]`.
- `GET /api/v1/admin/dashboard/ai-cost?range=30d&groupBy=tenant|role|tool` — returns `[{ groupKey, costInr }]`.
- `GET /api/v1/admin/dashboard/error-rate?range=24h` — returns `[{ route, count, rate }]`.
- `GET /api/v1/admin/dashboard/integrations` — returns `[{ integration, status, lastCheck, lastIncident }]`.

**Tenant routes (10):**
- `GET /api/v1/admin/tenants?businessType=&planTier=&status=&profileComplete=&signupDateFrom=&signupDateTo=&lastLoginFrom=&lastLoginTo=&search=&limit=50&offset=0` — list with filters.
- `GET /api/v1/admin/tenants/[id]` — detail.
- `POST /api/v1/admin/tenants/[id]/suspend` — body: `{ reason }`.
- `POST /api/v1/admin/tenants/[id]/reactivate` — body: `{ reason }`.
- `POST /api/v1/admin/tenants/[id]/cancel` — body: `{ reason, retentionDays }`.
- `POST /api/v1/admin/tenants/[id]/impersonate` — body: `{ reason, durationMinutes, writeMode }`.
- `POST /api/v1/admin/impersonation/end` — body: `{ sessionId }`.
- `POST /api/v1/admin/tenants/[id]/delete` — body: `{ reason }` (requires prior `DataExportRequest` completed).
- `GET /api/v1/admin/tenants/[id]/health` — returns `TenantHealthMetric[]` (last 30 days).
- `GET /api/v1/admin/tenants/[id]/feature-flags` — returns `FeatureFlagOverride[]`.
- `POST /api/v1/admin/tenants/[id]/feature-flags` — body: `{ flagSlug, enabled, reason }`.
- `PATCH /api/v1/admin/tenants/[id]/ai-budget` — body: `{ budgetInr, remainingBudgetInr, overBudgetAction }`.

**Team routes (8):**
- `GET /api/v1/admin/team?role=&isActive=&lastLoginFrom=&lastLoginTo=&limit=50&offset=0` — list.
- `POST /api/v1/admin/team` — body: `{ email, role, scope, personalNote }` (invite).
- `PATCH /api/v1/admin/team/[id]` — body: `{ role?, scope?, availability? }` (edit).
- `POST /api/v1/admin/team/[id]/deactivate` — body: `{ reason }`.
- `POST /api/v1/admin/team/[id]/revoke-sessions` — revoke all sessions.
- `POST /api/v1/admin/team/invite/accept` — body: `{ inviteToken, password, twoFactorSecret, twoFactorToken }` (accept invite).
- `GET /api/v1/admin/team/roles` — list `AdminRole[]`.
- `POST /api/v1/admin/team/roles` — create role (super_admin only).
- `PATCH /api/v1/admin/team/roles/[id]` — edit role (super_admin only).

**Audit log routes (3):**
- `GET /api/v1/admin/audit-log?adminUserId=&actionType=&targetType=&targetId=&fromDate=&toDate=&ip=&limit=100&offset=0` — list with filters.
- `POST /api/v1/admin/audit-log/export` — body: same filters. Returns `{ downloadUrl }` (async for large exports).
- `GET /api/v1/admin/audit-log/pii?adminUserId=&tenantId=&fromDate=&toDate=&limit=100&offset=0` — PII access log.

### Step 1.5 — Create admin UI pages under `src/app/admin/`

**IMPORTANT:** Admin UI is a SEPARATE Next.js route group at `/admin`. It does NOT share the tenant dashboard layout. Create `src/app/admin/layout.tsx` with its own sidebar nav + auth guard.

The auth guard: `src/app/admin/layout.tsx` checks for admin JWT in cookies. If absent/invalid, redirect to `/admin/auth/login`. If valid, render the layout with sidebar (sections filtered by `getEffectivePermissions(adminUser)`).

Pages to create (Phase 1 — 7 pages):
- `src/app/admin/layout.tsx` — admin layout (sidebar + top bar + content area). Sidebar shows only sections the admin can access (via `getEffectivePermissions`). Top bar shows admin name + role + "Logout" button.
- `src/app/admin/auth/login/page.tsx` — login form (email + password + 2FA token if enabled). Calls `POST /api/v1/admin/auth/login`. On success, stores JWT in cookie + redirects to `/admin`.
- `src/app/admin/auth/2fa/page.tsx` — 2FA setup page (shows QR code + asks for token verification).
- `src/app/admin/page.tsx` — super admin dashboard (overview). 10 cards as per PRD §3.1 features 1-10. Each card calls the relevant dashboard API route. Loads in < 2 seconds.
- `src/app/admin/tenants/page.tsx` — tenant list. Table with columns from PRD §3.2 feature 1. Filters + search + pagination. Export CSV button. Click row → `/admin/tenants/[id]`.
- `src/app/admin/tenants/[id]/page.tsx` — tenant detail. 8 sections from PRD §3.2 feature 2 (business info, plan + usage, team members, integrations, AI Employees, ASSET promotions, support tickets, audit log). Action buttons (suspend/reactivate/cancel/impersonate/delete) gated by RBAC.
- `src/app/admin/team/page.tsx` — team management. Table with columns from PRD §3.3 feature 1. Invite button (modal). Edit + deactivate + revoke sessions actions.
- `src/app/admin/audit-log/page.tsx` — audit log. Table with filters + export CSV.

Use existing shadcn/ui components (`Card, CardHeader, CardTitle, CardContent, Button, Input, Label, Badge, Tabs, Dialog, Select, Table`) from `@/components/ui/`. Use `api` from `@/lib/api-client` for API calls (extend it to support admin JWT — add an `adminApi` instance with the admin JWT cookie). Use `toast` from `sonner`. Use `recharts` for dashboard charts. Mobile-responsive. Light/dark mode via `next-themes`.

### Step 1.6 — Create 6 test files (~180 assertions)

Use the EXACT test pattern from `/home/z/my-project/tests/coaching-academic.test.ts` (read first 80 lines). Each test:
- Imports `db` from `../src/lib/db`
- Imports the relevant admin services
- Creates a fresh tenant + admin user at the top of `run()` (use `db.adminUser.create` + `db.tenant.create`)
- Cleanup all created records at the end (try/finally block with `db.*.deleteMany`)
- Uses `let passed = 0, failed = 0` + `assert` + `assertEqual` helpers
- Calls `process.exit(failed > 0 ? 1 : 0)` at end

**Test files:**

1. **`tests/admin-auth.test.ts`** (~40 assertions):
   - `enforcePasswordPolicy` — valid password (12+ chars + upper + number + symbol) passes; weak passwords fail with correct errors.
   - `hashAdminPassword` + `verifyAdminPassword` — round-trip works.
   - `signAdminJwt` + `verifyAdminJwt` — round-trip works. Expired JWT returns null. Invalid signature returns null. JWT without `isAdmin: true` returns null.
   - `generateTwoFactorSecret` + `verifyTwoFactorToken` — secret is base32, QR URL contains the secret, valid token verifies, invalid token fails.
   - `checkIpAllowlist` — empty allowlist allows all; non-empty allowlist allows listed IP, rejects unlisted IP.
   - `revokeAllAdminSessions` — sets `tokensInvalidAt = now`. Subsequent `verifyAdminJwt` for a JWT issued before returns null.
   - Login flow — `POST /api/v1/admin/auth/login` with valid credentials returns JWT + refreshToken. Invalid password returns 401. 2FA-enabled admin without `twoFactorToken` returns 401. 2FA with wrong token returns 401.

2. **`tests/admin-tenant.test.ts`** (~35 assertions):
   - `listTenants` — returns paginated list. Filters work (businessType, planTier, status, profileComplete). Search matches name + email + city.
   - `getTenant` — returns full detail with all 8 sections.
   - `suspendTenant` — sets status to "suspended". Audit log created. Throws if already suspended.
   - `reactivateTenant` — sets status to "active". Audit log created.
   - `cancelTenant` — sets status to "cancelled". Audit log created.
   - `impersonateTenant` — creates `ImpersonationSession` + returns JWT with `impersonatedBy`. JWT expires at `expiresAt` (max 60 min). Audit log created.
   - `endImpersonation` — sets session `isActive = false`. Audit log created.
   - `deleteTenant` — creates `DataDeletionRequest` with `graceEndsAt = now + 30 days`. Throws if no prior `DataExportRequest` completed. Audit log created.
   - `getTenantHealth` — returns `TenantHealthMetric[]` (last 30 days).
   - `createTenantFeatureFlagOverride` — creates `FeatureFlagOverride`. Audit log created.
   - `updateTenantAiBudget` — updates `CopilotTenantBudget`. Audit log created.

3. **`tests/admin-team.test.ts`** (~30 assertions):
   - `inviteTeamMember` — creates `TeamInvite`. Audit log created.
   - `acceptInvite` — validates invite token + password policy + 2FA. Creates `AdminUser`. Returns JWT. Throws for invalid invite token. Throws for weak password. Throws for invalid 2FA token.
   - `listTeamMembers` — returns paginated list. Filters work (role, isActive).
   - `editTeamMember` — updates role/scope. Throws if editing own role (privilege escalation). Throws if deactivating the last super_admin.
   - `deactivateTeamMember` — sets `isActive = false` + `tokensInvalidAt = now`. Audit log created.
   - `revokeAllSessions` — sets `tokensInvalidAt = now`. Subsequent JWT verification fails.

4. **`tests/admin-audit-log.test.ts`** (~25 assertions):
   - `writeAdminAuditLog` — creates a row. All fields populated.
   - `queryAdminAuditLog` — paginated. Filters work (adminUserId, actionType, targetType, targetId, date range, IP).
   - `exportAuditLog` — returns CSV. For small exports (< 10K rows), returns synchronously. For large exports, returns a download URL.
   - `logPiiAccess` — creates an `AdminAuditLog` row with `actionType = "pii_access"`. Fields populated.
   - `getPiiAccessLog` — paginated. Filters work.
   - `enforceRetentionPolicy` — deletes rows older than 7 years (financial) / 3 years (general). Verify counts.

5. **`tests/admin-rbac.test.ts`** (~30 assertions):
   - `canAccess` — for each of the 7 roles × 19 sections, verify the correct read/write/none per the RBAC matrix in PRD §4.5. (This is the matrix enforcement test — 7 × 19 = 133 combinations, but we test a representative sample of ~30.)
   - `super_admin` — canAccess returns true for all sections + both levels.
   - `support_agent` — canAccess returns true for "support" (R/W), false for "billing" (none), true for "tenants" (R only — write throws), true for "impersonation" (R/W read-only).
   - `billing_agent` — canAccess returns true for "billing" (R/W), false for "support", true for "tenants" (R only).
   - `assertCanAccess` — throws `Error("Permission denied")` when denied. Does not throw when allowed.
   - `getEffectivePermissions` — returns the full permission map for the admin.
   - `seedDefaultRoles` — idempotent. Creates 7 `AdminRole` rows with correct permissions. Running twice doesn't duplicate.

6. **`tests/admin-dashboard.test.ts`** (~20 assertions):
   - `GET /api/v1/admin/dashboard/overview` — returns all 10 metrics (mrr, arr, churnRate, trialToPaidConversion, activeTenants, queryVolume24h, aiCost24h, errorRate24h, pendingApprovals, integrationStatus). Values are numbers (not null/undefined).
   - MRR calculation — for 3 test tenants with subscriptions of ₹999, ₹1999, ₹3999, MRR = ₹6997.
   - ARR = MRR × 12.
   - Churn rate — for 100 tenants 30 days ago + 5 cancelled, churn = 5%.
   - Trial-to-paid conversion — for 10 tenants whose trial ended in last 30 days + 3 converted, conversion = 30%.
   - `GET /api/v1/admin/dashboard/mrr?range=30d` — returns 30 data points.
   - `GET /api/v1/admin/dashboard/query-volume?range=24h&groupBy=channel` — returns data per channel (website, whatsapp, instagram, sms, email).
   - `GET /api/v1/admin/dashboard/ai-cost?range=30d&groupBy=role` — returns data per role (R1-R7).
   - `GET /api/v1/admin/dashboard/error-rate?range=24h` — returns top error routes.
   - `GET /api/v1/admin/dashboard/integrations` — returns 11 integrations with status.

### Step 1.7 — Seed default roles + first super_admin

Create `prisma/seed-admin-roles.ts`:
- Calls `seedDefaultRoles()` from `rbac-service.ts`.
- Creates the first `AdminUser` with `role = "super_admin"`, `email = "admin@mindstack.ai"`, `password = "MindStack@2026"` (or from env var `FIRST_SUPER_ADMIN_PASSWORD`), `twoFactorEnabled = false` (must be set up on first login).
- Idempotent — running twice doesn't duplicate.

Add `"db:seed:admin-roles": "bun prisma/seed-admin-roles.ts"` to `package.json`. Run it once after `db:push`.

### Step 1.8 — Add admin UI to Next.js (no tenant dashboard changes)

The admin UI lives at `/admin` (separate route group). The tenant dashboard at `/` is UNCHANGED. The existing `admin-tab.tsx` (3,289 lines, owner-only) continues to work — Phase 4 will deprecate it after the new admin console is fully built.

Add a redirect from `/admin` to `/admin/auth/login` if no admin JWT cookie. The login page sets the cookie + redirects to `/admin`.

### Step 1.9 — Phase 1 acceptance

```bash
cd /home/z/my-project
bun run db:push                                  # 1. Schema (25 new Admin* models) — must succeed
bun run db:seed:admin-roles                     # 2. Seed roles + first super_admin
bun run lint                                     # 3. Lint 0 errors
bun tests/admin-auth.test.ts                     # 4. Tests pass
bun tests/admin-tenant.test.ts
bun tests/admin-team.test.ts
bun tests/admin-audit-log.test.ts
bun tests/admin-rbac.test.ts
bun tests/admin-dashboard.test.ts
bun run dev &                                    # 5. Dev server compiles
sleep 10
# 6. Hit /admin → redirect to /admin/auth/login
# 7. Login as admin@mindstack.ai / MindStack@2026 → redirect to /admin (super admin dashboard)
# 8. Verify dashboard loads in < 2 seconds with all 10 cards
# 9. Navigate to /admin/tenants → list loads
# 10. Navigate to /admin/team → list loads
# 11. Navigate to /admin/audit-log → list loads
# 12. Existing 17 admin routes still work (no regression) — verify a tenant owner can still access /admin/overview via their admin-tab.tsx
```

### Step 1.10 — Deliverables + worklog

After Phase 1 completes:
1. Save implementation report to `/home/z/my-project/backups/ADMIN-PANEL-20261012/PHASE1-IMPLEMENTATION/IMPLEMENTATION-REPORT.md`.
2. Append worklog entry to `/home/z/my-project/worklog.md` under `Task ID: ADMIN-PANEL-PHASE1-IMPL-20261012`.
3. Commit to git with message: `Admin Panel Phase 1 — Foundation + Super Admin Dashboard: 25 new Admin* models + admin auth + RBAC + super admin dashboard + tenant management + team management + audit log + 6 test files (~180 assertions)`.

---

## CRITICAL — DO NOT

- DO NOT modify the existing 17 `/api/v1/admin/*` routes (they keep working for the tenant owner-only `admin-tab.tsx` until Phase 4 deprecates it).
- DO NOT modify the tenant `User` model or tenant auth (admin auth is SEPARATE — `AdminUser` model).
- DO NOT modify any existing tenant dashboard tab (the admin UI is a separate route group at `/admin`).
- DO NOT use `getAuthContext` for admin routes — use the new `getAdminAuthContext`.
- DO NOT skip the RBAC enforcement — every admin route MUST call `assertCanAccess` + every write action MUST call `writeAdminAuditLog`.
- DO NOT store plaintext passwords — use `hashAdminPassword` (salted SHA-256, same as tenant).
- DO NOT store 2FA secrets in plaintext — encrypt via AES-256-GCM (use a `twoFactorSecretEncrypted` field if needed — but for v1, the salted hash from `hashPassword` is acceptable).
- DO NOT skip the 2FA requirement for super_admin + billing_agent + compliance_officer.
- DO NOT skip the IP allowlist for billing_agent + compliance_officer.
- DO NOT use `bun run build` (per project rules — only `bun run dev`).
- DO NOT mark Phase 1 complete until ALL: db:push succeeds + lint 0 errors + all 6 test files pass + dev server compiles + admin login flow works end-to-end + existing 17 routes still work (no regression).

---

## NEXT PHASE HANDOFF

After Phase 1 completes, Phase 2 (Support + Billing + Onboarding + Compliance + Impersonation) builds on:
- The `AdminUser` + `AdminRole` + `AdminPermission` + `AdminAuditLog` models (created in Phase 1).
- The `getAdminAuthContext` + `assertCanAccess` + `writeAdminAuditLog` helpers (created in Phase 1).
- The `SupportTicket`, `SupportTicketMessage`, `BillingAdjustment`, `OnboardingChecklist`, `DataExportRequest`, `DataDeletionRequest`, `ImpersonationSession` models (created in Phase 1 schema, populated in Phase 2).
- The admin UI layout + sidebar + auth guard (created in Phase 1).

Phase 2 starts by reading the worklog entry `ADMIN-PANEL-PHASE1-IMPL-20261012` to understand what was built + the PRD §5 Phase 2 for the spec.
