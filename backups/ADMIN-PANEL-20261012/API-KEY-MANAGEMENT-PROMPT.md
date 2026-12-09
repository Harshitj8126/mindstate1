# ADMIN PANEL — API KEY MANAGEMENT — IMPLEMENTATION PROMPT

> **The most detailed prompt for implementing enterprise-grade API Key Management in the MindStack AI Admin Panel.**
> **This covers: per-tenant ZAI API key provisioning, health monitoring, usage + cost tracking, rate limiting, key rotation, key revocation, key analytics, key alerting, key-to-tenant mapping, multi-key support, lifecycle management, security, and admin panel UI.**
> **Save this prompt. When ready to implement, paste it to the assistant.**

---

## MISSION

Implement a comprehensive API Key Management system for MindStack AI's admin panel that covers the entire lifecycle of ZAI (z-ai-web-dev-sdk) API keys — from provisioning per-tenant on signup, through health monitoring, usage/cost tracking, rate limiting, rotation, revocation, and retirement. This is critical infrastructure because every tenant's AI chatbot, AI Copilot, and AI Employee calls go through ZAI API keys, and unmanaged keys directly impact our AI costs, reliability, and security.

Currently, MindStack uses a SINGLE `.z-ai-config` file with ONE API key shared across ALL tenants. There is NO per-tenant key provisioning, NO per-key usage tracking, NO per-key cost tracking, NO per-key health monitoring, NO per-key rate limiting, and NO admin UI to view/manage keys. This is a critical gap that must be closed.

---

## CONTEXT — Files to read FIRST (mandatory)

1. **`/home/z/my-project/backups/ADMIN-PANEL-20261012/API-KEY-RESEARCH.md`** — 1,198 lines of industry research on how OpenAI, Stripe, AWS, Google Cloud, Twilio, Vercel, SendGrid, Razorpay, Postman, and Hugging Face manage API keys at scale. This is the authoritative research basis.

2. **`/home/z/my-project/src/lib/ai.ts`** — how `getZai()` works. Currently uses `ZAI.create()` which reads from `.z-ai-config` file (a SINGLE shared key). This must be refactored to support per-tenant key lookup.

3. **`/home/z/my-project/src/lib/api-key-service.ts`** — the existing tenant API key service (for tenants calling OUR API, not for ZAI keys). This pattern should be extended, not replaced.

4. **`/home/z/my-project/src/lib/usage-service-v2.ts`** — `trackAiUsage` currently tracks COUNT of AI calls per tenant (not cost, not tokens, not per-key). Must be extended.

5. **`/home/z/my-project/prisma/schema.prisma`** — existing `ApiKey` model (for tenant API keys) + `CopilotTenantBudget` (per-tenant token cap) + `AiActionLog` (per-action logging) + `AnalyticsEvent` (usage events). New models will be added.

6. **`/home/z/my-project/src/lib/admin/`** — all 20 existing admin lib files. The new API key management service will be added here.

7. **`/home/z/my-project/src/app/admin/`** — all existing admin UI pages. A new API Keys page will be added to the sidebar.

8. **`/home/z/my-project/.z-ai-config`** — the current shared ZAI config file. Must be migrated to per-tenant keys.

---

## CURRENT STATE (the gap)

1. **ZAI SDK uses a SINGLE `.z-ai-config` file** with one `baseUrl` + one `apiKey` — ALL tenants share the same key
2. **No per-tenant ZAI API key provisioning** — when a new tenant signs up, no key is generated or assigned
3. **`trackAiUsage` tracks COUNT only** — no token count, no cost per call, no per-key breakdown
4. **`CopilotTenantBudget` tracks token CAP** — but not actual per-call token usage or per-key usage
5. **`AiActionLog` tracks duration + actionType** — but NOT token count, NOT cost, NOT which API key was used
6. **Rate limiting exists for tenant API keys** (`api-key-service.ts checkApiRateLimit`) — but NOT for ZAI API calls
7. **No admin UI** for viewing ZAI API keys, their health, usage, cost, or rate limits
8. **No key rotation** — the single shared key has never been rotated
9. **No key health monitoring** — no way to know if the ZAI API key is valid, expired, rate-limited, or quota-exceeded
10. **No key alerting** — no alerts when a key is about to expire, rate-limited, or over budget
11. **No cost impact analysis** — no way to see which tenants/keys cost the most, which are most efficient

---

## IMPLEMENTATION — Step by Step

### Step 1 — New Prisma Models

Add these models to `prisma/schema.prisma`:

```prisma
// ─── API Key Management — ZAI SDK keys per tenant ──────────────────────────

model ZaiApiKey {
  id                    String   @id @default(cuid())
  tenantId              String
  name                  String   // "Primary", "Backup", "Enterprise"
  keyPrefix             String   // first 8 chars for display (zai_live_XXXX...)
  hashedKey             String   // SHA-256 hash of the full key
  baseUrl               String   @default("https://api.z.ai")
  // Key state: active → rotating → retired → revoked
  status                String   @default("active") // active|rotating|retired|revoked|expired
  // Scoping: which ZAI API features this key can access
  scopesJson            String   @default("[]") // JSON: ["chat.completions","audio.tts","audio.asr","images.generations","images.edits"]
  // Rate limits per key
  rateLimitPerMin       Int      @default(60)
  rateLimitPerHour      Int      @default(3600)
  rateLimitPerDay       Int      @default(50000)
  // Spend cap per key (in paise)
  monthlySpendCapPaise  Int      @default(100000) // ₹1,000 default
  // Usage tracking (aggregated, refreshed hourly via cron)
  callsToday            Int      @default(0)
  callsThisMonth        Int      @default(0)
  tokensToday           Int      @default(0)
  tokensThisMonth       Int      @default(0)
  costTodayPaise         Int      @default(0)
  costThisMonthPaise     Int      @default(0)
  lastCallAt            DateTime?
  lastErrorAt           DateTime?
  lastErrorMessage      String?
  // Key health metrics (aggregated, refreshed every 5 min via cron)
  errorRate24h          Float    @default(0) // % of calls that returned 4xx/5xx
  latencyP95Ms         Int      @default(0) // 95th percentile latency in ms
  quotaUsagePercent     Float    @default(0) // % of monthly spend cap used
  // Lifecycle
  expiresAt             DateTime? // null = no expiry
  rotatedFromId         String?  // if this key was created by rotating another key
  rotatedAt            DateTime?
  retiredAt            DateTime?
  revokedAt            DateTime?
  revokedBy            String?  // AdminUser.id
  // Metadata
  createdBy             String?  // AdminUser.id (if created by admin) or "system" (auto-provisioned)
  createdAt             DateTime @default(now())
  updatedAt             DateTime @updatedAt

  tenant                Tenant   @relation("TenantZaiApiKeys", fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId, status])
  @@index([status, quotaUsagePercent])
  @@index([expiresAt])
}

model ZaiApiKeyCallLog {
  id                String   @id @default(cuid())
  tenantId          String
  apiKeyId          String
  // Call details
  endpoint          String   // "chat.completions.create" | "audio.tts.create" | etc.
  method            String   // POST
  requestTokens     Int      @default(0) // prompt tokens
  responseTokens    Int      @default(0) // completion tokens
  totalTokens       Int      @default(0)
  costPaise         Int      @default(0) // cost in paise (₹ × 100)
  // Response details
  statusCode        Int      @default(200)
  errorMessage      String?
  durationMs        Int      @default(0)
  // Context
  source            String   // "chatbot" | "copilot" | "ai_employee" | "api_key" | "admin"
  roleId            String?  // if AI Employee: R1-R7
  copilotToolSlug   String?  // if Copilot: tool slug
  // Timestamps
  createdAt         DateTime @default(now())

  tenant            Tenant   @relation("TenantZaiCallLogs", fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId, apiKeyId, createdAt])
  @@index([apiKeyId, createdAt])
  @@index([statusCode, createdAt])
  @@index([tenantId, source, createdAt])
}

model ZaiApiKeyHealth {
  id                String   @id @default(cuid())
  apiKeyId          String
  // Health snapshot (every 5 min via cron)
  snapshotAt        DateTime
  status            String   // "healthy" | "degraded" | "down" | "rate_limited" | "quota_exceeded" | "expired"
  errorRate         Float    // % of calls that returned 4xx/5xx in last 5 min
  avgLatencyMs      Int      // average latency in last 5 min
  p95LatencyMs      Int      // 95th percentile latency in last 5 min
  callsInWindow     Int      // number of calls in last 5 min
  tokensInWindow    Int      // tokens consumed in last 5 min
  costInWindowPaise Int      // cost in last 5 min (paise)
  quotaUsagePercent Float    // % of monthly cap used
  rateLimitRemaining Int     // calls remaining in current rate limit window
  rateLimitResetAt  DateTime? // when the rate limit window resets
  errorMessage      String?
  createdAt         DateTime @default(now())

  @@index([apiKeyId, snapshotAt])
  @@index([status, snapshotAt])
}

model ZaiApiKeyAlert {
  id                String   @id @default(cuid())
  apiKeyId          String
  tenantId          String
  alertType         String   // "key_expired" | "rate_limited" | "quota_exceeded" | "error_spike" | "latency_spike" | "key_revoked" | "key_rotated" | "spend_cap_reached"
  severity          String   @default("warning") // info|warning|critical
  title             String
  body              String?
  status            String   @default("active") // active|acknowledged|resolved
  acknowledgedBy    String?  // AdminUser.id
  acknowledgedAt    DateTime?
  resolvedAt        DateTime?
  createdAt         DateTime @default(now())

  @@index([apiKeyId, status, createdAt])
  @@index([tenantId, status])
  @@index([alertType, severity, status])
}

model ZaiKeyProvisioningLog {
  id                String   @id @default(cuid())
  tenantId          String
  apiKeyId          String?
  // Provisioning event
  eventType         String   // "provisioned" | "rotated" | "retired" | "revoked" | "renewed"
  triggeredBy       String   // AdminUser.id or "system" (auto) or "tenant" (self-service)
  reason            String?
  previousKeyId     String?  // for rotation: the old key
  newKeyId          String?  // for rotation: the new key
  success           Boolean  @default(true)
  errorMessage      String?
  createdAt         DateTime @default(now())

  @@index([tenantId, createdAt])
  @@index([eventType, createdAt])
}
```

Also add reverse relations on `Tenant`:
```prisma
  zaiApiKeys              ZaiApiKey[]             @relation("TenantZaiApiKeys")
  zaiApiKeyCallLogs      ZaiApiKeyCallLog[]      @relation("TenantZaiCallLogs")
```

Run `bun run db:push`.

### Step 2 — Create lib file: `src/lib/admin/zai-key-service.ts` (~500 LOC)

Exports:

**Key Provisioning:**
- `provisionKey(tenantId, options?: { name?, scopes?, rateLimits?, monthlySpendCapPaise? }): Promise<{ apiKey: ZaiApiKey, plaintextKey: string }>` — generates a new ZAI API key for a tenant. Creates a random key (format: `zai_live_<32_random_chars>`), hashes it (SHA-256), stores the hash + prefix, returns the plaintext ONCE. Creates a `ZaiKeyProvisioningLog` with `eventType="provisioned"`. If `scopes` not provided, defaults to all ZAI scopes (chat.completions, audio.tts, audio.asr, images.generations, images.edits).
- `autoProvisionOnSignup(tenantId): Promise<void>` — called automatically when a new tenant signs up (hook into the signup flow). Provisions a default key with standard rate limits (60/min, 3600/hour, 50000/day) and ₹1,000 monthly spend cap. Creates a `ZaiKeyProvisioningLog` with `triggeredBy="system"`.

**Key Retrieval:**
- `listKeys(filters: { tenantId?, status?, minQuotaUsage?, expiringBefore? }, pagination): Promise<{ rows: ZaiApiKey[], total: number }>` — list all keys with filters. For the admin panel.
- `getKeyDetail(apiKeyId): Promise<ZaiApiKey & { recentCalls: ZaiApiKeyCallLog[], healthSnapshots: ZaiApiKeyHealth[], alerts: ZaiApiKeyAlert[] }>` — full detail with recent call logs, health history, and active alerts.
- `getActiveKeyForTenant(tenantId): Promise<ZaiApiKey | null>` — returns the active key for a tenant (used by `getZai()` in `ai.ts`). If tenant has multiple active keys, returns the one with the most remaining quota. If no active key, throws `Error("No active ZAI API key for tenant")`.

**Key Lifecycle:**
- `rotateKey(adminCtx, apiKeyId, options?: { gracePeriodHours? }): Promise<{ newKey: ZaiApiKey, plaintextKey: string, oldKeyStatus: string }>` — rotates a key: creates a new key with the same scopes + rate limits + spend cap, marks the old key as `status="rotating"` (still active for `gracePeriodHours` or 24h default, so existing in-flight requests don't fail), after the grace period the old key is marked `status="retired"`. Creates a `ZaiKeyProvisioningLog` with `eventType="rotated"`. Creates a `ZaiApiKeyAlert` with `alertType="key_rotated"`.
- `revokeKey(adminCtx, apiKeyId, reason): Promise<void>` — immediately marks the key as `status="revoked"`, sets `revokedAt=now`, `revokedBy=adminCtx.adminUserId`. Creates a `ZaiKeyProvisioningLog` with `eventType="revoked"`. Creates a `ZaiApiKeyAlert` with `alertType="key_revoked"`. The key can no longer be used by `getZai()`.
- `renewKey(adminCtx, apiKeyId, newExpiry: Date): Promise<void>` — extends the key's expiry. Creates a `ZaiKeyProvisioningLog` with `eventType="renewed"`.
- `retireKey(apiKeyId): Promise<void>` — marks the key as `status="retired"` (internal — called by the rotation cron after the grace period expires).
- `updateKeyLimits(adminCtx, apiKeyId, patch: { rateLimitPerMin?, rateLimitPerHour?, rateLimitPerDay?, monthlySpendCapPaise? }): Promise<void>` — updates the rate limits + spend cap for a key. Audit log.

**Usage Tracking:**
- `logCall(params: { tenantId, apiKeyId, endpoint, method, requestTokens, responseTokens, totalTokens, costPaise, statusCode, errorMessage?, durationMs, source, roleId?, copilotToolSlug? }): Promise<void>` — creates a `ZaiApiKeyCallLog` row. Called by EVERY ZAI API call (hook into `getZai()` or `createChatWithRetry`).
- `getUsageSummary(apiKeyId, dateRange: { fromDate, toDate }): Promise<{ totalCalls, totalTokens, totalCostPaise, errorCount, avgLatencyMs, byEndpoint: any[], byDay: any[] }>` — aggregated usage for a key.
- `getUsageByTenant(tenantId, dateRange): Promise<{ totalCalls, totalTokens, totalCostPaise, byKey: any[], byDay: any[] }>` — usage for a tenant across all their keys.
- `getCostBreakdown(filters: { tenantId?, apiKeyId?, fromDate, toDate, groupBy: "tenant"|"key"|"endpoint"|"source"|"role" }): Promise<{ rows: any[], totalCostPaise: number }>` — cost breakdown for the admin dashboard.

**Health Monitoring:**
- `recordHealthSnapshot(apiKeyId): Promise<void>` — queries the last 5 min of `ZaiApiKeyCallLog` rows, computes error rate, avg/p95 latency, calls/tokens/cost in window, quota usage %, rate limit remaining. Creates a `ZaiApiKeyHealth` row. If status changes (healthy → degraded/down/rate_limited/quota_expired), creates a `ZaiApiKeyAlert`.
- `checkKeyHealth(apiKeyId): Promise<{ status, errorRate, latencyP95, quotaUsage, rateLimitRemaining }>` — returns the latest health snapshot.
- `getHealthDashboard(): Promise<{ healthy: number, degraded: number, down: number, rateLimited: number, quotaExceeded: number, expired: number, total: number }>` — summary of all keys' health statuses.
- `healthCheckCron(): Promise<void>` — runs `recordHealthSnapshot` for ALL active keys. Called every 5 min by the scheduler.

**Rate Limiting:**
- `checkRateLimit(apiKeyId): Promise<{ allowed: boolean, remaining: number, resetAt: Date }>` — checks if the key is within its rate limits (per-min, per-hour, per-day). Returns `allowed=false` if any limit is exceeded, with `remaining` + `resetAt` for the most restrictive limit. If rate-limited, creates a `ZaiApiKeyAlert` with `alertType="rate_limited"`.
- `getRateLimitStatus(apiKeyId): Promise<{ perMin: { limit, used, remaining, resetAt }, perHour: { ... }, perDay: { ... } }>` — detailed rate limit status for the admin UI.

**Alerting:**
- `listAlerts(filters: { apiKeyId?, tenantId?, alertType?, severity?, status? }, pagination): Promise<{ rows: ZaiApiKeyAlert[], total: number }>`
- `acknowledgeAlert(adminCtx, alertId): Promise<void>`
- `resolveAlert(adminCtx, alertId): Promise<void>`
- `alertCheckCron(): Promise<void>` — checks all keys for: (a) expired keys (`expiresAt < now` → `alertType="key_expired"`, `severity="critical"`), (b) quota usage > 80% (`alertType="spend_cap_reached"`, `severity="warning"`), (c) quota usage > 100% (`alertType="quota_exceeded"`, `severity="critical"`), (d) error rate > 10% (`alertType="error_spike"`, `severity="warning"`), (e) latency p95 > 5000ms (`alertType="latency_spike"`, `severity="warning"`). Creates alerts for any new conditions. Called every 15 min by the scheduler.

**Key-to-Tenant Mapping:**
- `getTenantKeys(tenantId): Promise<ZaiApiKey[]>` — all keys for a tenant (including retired/revoked for history).
- `getKeyTenant(apiKeyId): Promise<Tenant>` — which tenant owns a key.
- `getKeysByPlanTier(planTier): Promise<ZaiApiKey[]>` — all keys for tenants on a specific plan tier (for bulk operations).

**Bulk Operations:**
- `bulkRotateKeys(adminCtx, filters: { planTier?, status? }): Promise<{ rotated: number, failed: number }>` — rotates all matching keys. Super_admin only.
- `bulkUpdateSpendCaps(adminCtx, filters: { planTier? }, newCapPaise: number): Promise<{ updated: number }>` — updates spend caps for all matching keys. Super_admin only.
- `bulkRevokeKeys(adminCtx, filters: { tenantId?, status? }, reason: string): Promise<{ revoked: number }>` — revokes all matching keys. Super_admin only.

**Security:**
- `verifyKey(plaintextKey: string): Promise<{ apiKey: ZaiApiKey, tenant: Tenant } | null>` — verifies a plaintext key against the stored hashes. Returns the key + tenant if valid, null if invalid/revoked/expired.
- `maskKey(apiKey: ZaiApiKey): string` — returns `zai_live_XXXX...XXXX` (first 8 + last 4 chars, masked middle) for UI display.
- `encryptKey(plaintextKey: string): string` — encrypts a key for storage (AES-256-GCM if crypto available, SHA-256 hash otherwise).
- `decryptKey(encryptedKey: string): string` — decrypts a key (only if AES-256-GCM was used).

### Step 3 — Refactor `getZai()` in `src/lib/ai.ts`

Currently:
```typescript
let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null
async function getZai() {
  if (!zaiInstance) { zaiInstance = await ZAI.create() }
  return zaiInstance
}
```

Refactored to support per-tenant keys:
```typescript
const zaiInstances = new Map<string, any>() // tenantId → ZAI instance

async function getZai(tenantId: string) {
  if (zaiInstances.has(tenantId)) return zaiInstances.get(tenantId)

  const apiKey = await getActiveKeyForTenant(tenantId)
  if (!apiKey) throw new Error(`No active ZAI API key for tenant ${tenantId}`)

  // Check rate limits BEFORE creating the instance
  const rateLimitCheck = await checkRateLimit(apiKey.id)
  if (!rateLimitCheck.allowed) {
    throw new Error(`ZAI API key rate limited for tenant ${tenantId}. Resets at ${rateLimitCheck.resetAt}`)
  }

  // Create ZAI instance with this tenant's key
  const instance = await ZAI.create({
    baseUrl: apiKey.baseUrl,
    apiKey: decryptKey(apiKey.hashedKey), // or the plaintext key stored securely
  })

  zaiInstances.set(tenantId, instance)
  return instance
}
```

Also update ALL callers of `getZai()` to pass `tenantId`:
- `createChatWithRetry(body, tenantId)` — add `tenantId` parameter
- All AI Employee tick functions
- All Copilot agent loop functions
- All RAG retrieval functions
- All web search functions
- All TTS/ASR/image generation functions

After each ZAI API call, call `logCall()` to record the usage:
```typescript
const result = await zai.chat.completions.create(body)
await logCall({
  tenantId,
  apiKeyId: apiKey.id,
  endpoint: "chat.completions.create",
  method: "POST",
  requestTokens: result.usage?.prompt_tokens || 0,
  responseTokens: result.usage?.completion_tokens || 0,
  totalTokens: result.usage?.total_tokens || 0,
  costPaise: computeCost(result.usage?.total_tokens || 0),
  statusCode: 200,
  durationMs: Date.now() - startTime,
  source: "chatbot",
})
```

### Step 4 — Create API routes under `/api/v1/admin/api-keys/`

**Key CRUD (10 routes):**
- `GET /api/v1/admin/api-keys` — list all keys with filters (tenantId, status, minQuotaUsage, expiringBefore)
- `POST /api/v1/admin/api-keys` — provision a new key for a tenant (body: { tenantId, name?, scopes?, rateLimits?, monthlySpendCapPaise? })
- `GET /api/v1/admin/api-keys/[id]` — key detail (with recent calls, health, alerts)
- `PATCH /api/v1/admin/api-keys/[id]` — update key limits (rateLimitPerMin, rateLimitPerHour, rateLimitPerDay, monthlySpendCapPaise, expiresAt, scopes)
- `DELETE /api/v1/admin/api-keys/[id]` — revoke key (body: { reason })
- `POST /api/v1/admin/api-keys/[id]/rotate` — rotate key (body: { gracePeriodHours? })
- `POST /api/v1/admin/api-keys/[id]/renew` — renew key expiry (body: { newExpiry })
- `GET /api/v1/admin/api-keys/[id]/usage` — usage summary (query: fromDate, toDate)
- `GET /api/v1/admin/api-keys/[id]/health` — health history (query: fromDate, toDate)
- `GET /api/v1/admin/api-keys/[id]/rate-limit-status` — rate limit status

**Key Alerts (4 routes):**
- `GET /api/v1/admin/api-keys/alerts` — list alerts (filter: apiKeyId, tenantId, alertType, severity, status)
- `POST /api/v1/admin/api-keys/alerts/[id]/acknowledge` — acknowledge alert
- `POST /api/v1/admin/api-keys/alerts/[id]/resolve` — resolve alert
- `GET /api/v1/admin/api-keys/health-dashboard` — health dashboard summary

**Cost + Usage Analytics (4 routes):**
- `GET /api/v1/admin/api-keys/cost-breakdown` — cost breakdown (query: tenantId, apiKeyId, fromDate, toDate, groupBy)
- `GET /api/v1/admin/api-keys/usage-by-tenant` — usage by tenant (query: fromDate, toDate)
- `GET /api/v1/admin/api-keys/usage-by-endpoint` — usage by ZAI endpoint (query: fromDate, toDate)
- `GET /api/v1/admin/api-keys/usage-by-source` — usage by source (chatbot/copilot/ai_employee/api_key/admin)

**Bulk Operations (3 routes):**
- `POST /api/v1/admin/api-keys/bulk-rotate` — bulk rotate (body: { filters: { planTier?, status? } })
- `POST /api/v1/admin/api-keys/bulk-update-caps` — bulk update spend caps (body: { filters: { planTier? }, newCapPaise })
- `POST /api/v1/admin/api-keys/bulk-revoke` — bulk revoke (body: { filters: { tenantId?, status? }, reason })

**Provisioning (2 routes):**
- `POST /api/v1/admin/api-keys/provision` — provision a key for a specific tenant (body: { tenantId, name?, scopes?, rateLimits?, monthlySpendCapPaise? })
- `POST /api/v1/admin/api-keys/auto-provision` — auto-provision keys for all tenants that don't have one yet

**Key Health + Alerting Cron (2 routes, no auth — scheduler only):**
- `POST /api/v1/admin/api-keys/health-check-cron` — run health check for all keys (called by scheduler every 5 min)
- `POST /api/v1/admin/api-keys/alert-check-cron` — run alert check for all keys (called by scheduler every 15 min)

### Step 5 — Create admin UI page: `src/app/admin/api-keys/page.tsx`

**Main page (list view):**
- Health dashboard cards at top: Healthy (green), Degraded (yellow), Down (red), Rate Limited (orange), Quota Exceeded (purple), Expired (gray) — each with count
- Total cost today + this month (big number cards)
- Key table with columns: Tenant Name, Key Name, Key Prefix (masked), Status (badge: active/rotating/retired/revoked/expired), Calls Today, Tokens Today, Cost Today, Quota Usage % (progress bar), Error Rate %, Latency P95 (ms), Expires At, Last Call At
- Filters: status (active/rotating/retired/revoked/expired), tenant search, min quota usage %, expiring before (date picker)
- Buttons per key row: View Detail, Rotate, Revoke, Update Limits
- Top-right: "Provision Key" button (opens dialog: select tenant, name, scopes, rate limits, spend cap)
- Top-right: "Auto-Provision" button (provisions keys for all tenants without one)
- Export CSV button

**Key detail view** (inline expansion or separate page `/admin/api-keys/[id]`):
- Key info: name, prefix (masked), status, created at, expires at, last used, last error
- Rate limits: per-min, per-hour, per-day (with used/remaining/limit + progress bars)
- Spend cap: monthly cap, used this month, remaining (progress bar)
- Usage chart: calls per day (last 30 days, line chart with recharts)
- Cost chart: cost per day (last 30 days, bar chart with recharts)
- Error rate chart: error rate per hour (last 24 hours, line chart)
- Latency chart: p95 latency per hour (last 24 hours, line chart)
- Recent calls table: last 100 calls (timestamp, endpoint, tokens, cost, status code, duration, error)
- Active alerts: list of unresolved alerts for this key
- Health history: last 24 health snapshots (status, error rate, latency, calls, tokens)
- Actions: Rotate, Revoke, Renew (extend expiry), Update Limits

### Step 6 — Add to admin sidebar

Add "API Keys" to the nav items in `src/app/admin/layout.tsx`:
```typescript
{ label: "API Keys", href: "/admin/api-keys", icon: Key, section: "api_keys" },
```

Add `api_keys` to the RBAC matrix in `src/lib/admin/rbac-service.ts`:
- `super_admin`: write
- `engineering`: write
- `admin`: read
- `billing_agent`: read (can see cost but not manage keys)
- `support_agent`: none
- `onboarding_specialist`: none
- `compliance_officer`: read (can see key audit trail)

### Step 7 — Wire into the signup flow

Edit the tenant signup route (`/api/v1/auth/signup`) to call `autoProvisionOnSignup(tenantId)` after the tenant is created. This ensures every new tenant gets a ZAI API key automatically.

### Step 8 — Add cron jobs

Add to the scheduler route (`/api/v1/scheduler?cron=1`):
- Every 5 min: `zai-key-service.healthCheckCron()` — record health snapshot for all active keys
- Every 15 min: `zai-key-service.alertCheckCron()` — check for expired/rate-limited/quota-exceeded keys
- Every 1 hour: `zai-key-service.aggregateUsageCron()` — aggregate `ZaiApiKeyCallLog` into `ZaiApiKey.callsToday/callsThisMonth/tokensToday/tokensThisMonth/costTodayPaise/costThisMonthPaise`
- Every 24 hours: `zai-key-service.retireExpiredKeysCron()` — mark keys past their grace period as retired

### Step 9 — Write test file: `tests/admin-api-keys.test.ts` (~50 assertions)

Tests:
1. `provisionKey` — creates a key with correct prefix/hash, returns plaintext ONCE, creates provisioning log
2. `autoProvisionOnSignup` — auto-provisions with default limits
3. `listKeys` — filters work (by tenant, status, quota usage, expiry)
4. `getKeyDetail` — returns key + recent calls + health + alerts
5. `getActiveKeyForTenant` — returns the active key; throws if no active key
6. `rotateKey` — creates new key, marks old as rotating, after grace period retires old
7. `revokeKey` — immediately marks as revoked, creates alert
8. `renewKey` — extends expiry
9. `updateKeyLimits` — updates rate limits + spend cap
10. `logCall` — creates call log with all fields
11. `getUsageSummary` — aggregates calls/tokens/cost
12. `getCostBreakdown` — groups by tenant/key/endpoint/source/role
13. `recordHealthSnapshot` — computes error rate, latency, quota usage
14. `checkRateLimit` — returns allowed/remaining/resetAt; blocks when over limit
15. `checkKeyHealth` — returns latest health status
16. `getHealthDashboard` — returns counts by status
17. `alertCheckCron` — creates alerts for expired/quota/error/latency
18. `listAlerts` + `acknowledgeAlert` + `resolveAlert`
19. `bulkRotateKeys` — rotates all matching keys
20. `bulkUpdateSpendCaps` — updates caps for all matching keys
21. `bulkRevokeKeys` — revokes all matching keys
22. `maskKey` — returns masked prefix
23. `verifyKey` — validates plaintext against hash
24. `getTenantKeys` — returns all keys for a tenant
25. `getKeysByPlanTier` — returns keys by plan tier

### Step 10 — Migrate existing tenants

Create a migration script `prisma/seed-zai-api-keys.ts` that:
1. Reads the current `.z-ai-config` file to get the shared API key + baseUrl
2. For each existing tenant in the DB, provisions a `ZaiApiKey` with the SAME shared key (all tenants share the same ZAI key initially, but now it's tracked per-tenant in the DB)
3. Sets each key's rate limits based on the tenant's plan tier:
   - student: 10/min, 100/hour, 500/day, ₹100/month cap
   - starter: 30/min, 500/hour, 5000/day, ₹500/month cap
   - growth: 60/min, 1000/hour, 20000/day, ₹2,000/month cap
   - professional: 60/min, 2000/hour, 50000/day, ₹5,000/month cap
   - business: 60/min, 5000/hour, 200000/day, ₹20,000/month cap
4. Creates a `ZaiKeyProvisioningLog` for each with `triggeredBy="system"`, `eventType="provisioned"`
5. Idempotent — running twice doesn't duplicate keys

Run: `bun run db:seed-zai-api-keys` (add to package.json scripts).

### Step 11 — Acceptance

```bash
cd /home/z/my-project
bun run db:push                              # Schema with new models
bun run db:seed-zai-api-keys                 # Migrate existing tenants
bun run lint                                  # 0 errors
bun tests/admin-api-keys.test.ts              # All tests pass
bun run dev &                                # Dev server compiles
# Agent Browser: /admin/api-keys → key list loads with health dashboard cards
# Click a key → detail view loads with usage/cost/error/latency charts
# Click "Provision Key" → dialog opens, select tenant, create key
# Click "Rotate" on a key → old key marked rotating, new key created
# Click "Revoke" → key immediately revoked
```

### Step 12 — Deliverables

Save implementation report to `/home/z/my-project/backups/ADMIN-PANEL-20261012/API-KEYS-IMPLEMENTATION/IMPLEMENTATION-REPORT.md`. Append worklog entry `ADMIN-PANEL-API-KEYS-IMPL-20261013`. Commit to git.

---

## CRITICAL — DO NOT

- DO NOT modify the existing `ApiKey` model (that's for tenant API keys calling OUR API — this new system is for ZAI SDK keys calling the Z.AI API)
- DO NOT remove the `.z-ai-config` file until the migration is complete and all tenants have keys in the DB
- DO NOT break existing AI calls — the `getZai()` refactor must be backward-compatible (if a tenant has no key in the DB, fall back to the shared `.z-ai-config` key with a warning log)
- DO NOT store plaintext ZAI keys in the DB — always hash (SHA-256) or encrypt (AES-256-GCM)
- DO NOT expose the full key in any API response — always return the masked prefix (`zai_live_XXXX...XXXX`)
- DO NOT skip the rate limit check before making ZAI API calls — this is critical for cost control
- DO NOT skip the `logCall()` after each ZAI API call — this is critical for usage/cost tracking
- DO NOT use `bun run build`

---

## NEXT PHASE HANDOFF

After this implementation, the admin panel will have full API key management capabilities. The next enhancement would be:
- Per-key webhook events (key.rotated, key.revoked, key.expired, key.rate_limited) sent to a webhook URL configured per tenant
- Self-service key management for tenants (tenants can view their own keys, rotate them, see their own usage)
- Key scoping enforcement (if a key has scope `["chat.completions"]` only, block calls to `audio.tts`)
- Key-based A/B testing (route some traffic to a different ZAI model via a different key)
- Key cost forecasting (predict next month's cost based on usage trend)
- Key comparison (compare cost/efficiency across keys)
