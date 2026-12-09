// src/lib/admin/zai-key-service.ts
// API Key Management — ZAI SDK keys per tenant.
// Provisioning, retrieval, lifecycle, usage tracking, health monitoring,
// rate limiting, alerting, bulk operations, security.

import { db } from "../db"
import { writeAdminAuditLog } from "./audit-log-service"
import { hashPassword, sha256 } from "../auth"
import crypto from "crypto"

// ─── Constants ─────────────────────────────────────────────────────────────

const KEY_PREFIX = "zai_live_"
const ALL_ZAI_SCOPES = ["chat.completions", "audio.tts", "audio.asr", "images.generations", "images.edits"]

const PLAN_LIMITS: Record<string, { perMin: number; perHour: number; perDay: number; monthlyCapPaise: number }> = {
  student: { perMin: 10, perHour: 100, perDay: 500, monthlyCapPaise: 10000 },
  starter: { perMin: 30, perHour: 500, perDay: 5000, monthlyCapPaise: 50000 },
  growth: { perMin: 60, perHour: 1000, perDay: 20000, monthlyCapPaise: 200000 },
  professional: { perMin: 60, perHour: 2000, perDay: 50000, monthlyCapPaise: 500000 },
  business: { perMin: 60, perHour: 5000, perDay: 200000, monthlyCapPaise: 2000000 },
}

// ─── Key Provisioning ──────────────────────────────────────────────────────

export async function provisionKey(
  tenantId: string,
  options?: { name?: string; scopes?: string[]; rateLimitPerMin?: number; rateLimitPerHour?: number; rateLimitPerDay?: number; monthlySpendCapPaise?: number },
  adminCtx?: any,
): Promise<{ apiKey: any; plaintextKey: string }> {
  const plaintextKey = KEY_PREFIX + crypto.randomBytes(24).toString("hex")
  const keyPrefix = plaintextKey.slice(0, 12)
  const hashedKey = sha256(plaintextKey)

  const apiKey = await db.zaiApiKey.create({
    data: {
      tenantId,
      name: options?.name || "Primary",
      keyPrefix,
      hashedKey,
      scopesJson: JSON.stringify(options?.scopes || ALL_ZAI_SCOPES),
      rateLimitPerMin: options?.rateLimitPerMin || 60,
      rateLimitPerHour: options?.rateLimitPerHour || 3600,
      rateLimitPerDay: options?.rateLimitPerDay || 50000,
      monthlySpendCapPaise: options?.monthlySpendCapPaise || 100000,
      createdBy: adminCtx?.adminUserId || "system",
    },
  })

  await db.zaiKeyProvisioningLog.create({
    data: {
      tenantId,
      apiKeyId: apiKey.id,
      eventType: "provisioned",
      triggeredBy: adminCtx?.adminUserId || "system",
      reason: options?.name ? `Provisioned key: ${options.name}` : "Auto-provisioned",
    },
  })

  if (adminCtx) {
    await writeAdminAuditLog({
      adminUserId: adminCtx.adminUserId, actionType: "zai_key_provision", targetType: "api_key",
      targetId: apiKey.id, reason: `Provisioned ZAI API key for tenant ${tenantId}`, ip: adminCtx.ip, userAgent: adminCtx.userAgent,
    })
  }

  return { apiKey, plaintextKey }
}

export async function autoProvisionOnSignup(tenantId: string): Promise<void> {
  const existing = await db.zaiApiKey.findFirst({ where: { tenantId, status: "active" } })
  if (existing) return // Already has an active key

  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { planTier: true } })
  const limits = PLAN_LIMITS[tenant?.planTier || "growth"] || PLAN_LIMITS.growth

  await provisionKey(tenantId, {
    name: "Primary",
    rateLimitPerMin: limits.perMin,
    rateLimitPerHour: limits.perHour,
    rateLimitPerDay: limits.perDay,
    monthlySpendCapPaise: limits.monthlyCapPaise,
  })
}

// ─── Key Retrieval ─────────────────────────────────────────────────────────

export async function listKeys(
  filters: { tenantId?: string; status?: string; minQuotaUsage?: number; expiringBefore?: Date },
  pagination: { limit: number; offset: number },
): Promise<{ rows: any[]; total: number }> {
  const where: any = {}
  if (filters.tenantId) where.tenantId = filters.tenantId
  if (filters.status) where.status = filters.status
  if (filters.minQuotaUsage) where.quotaUsagePercent = { gte: filters.minQuotaUsage }
  if (filters.expiringBefore) where.expiresAt = { lt: filters.expiringBefore }
  const [rows, total] = await Promise.all([
    db.zaiApiKey.findMany({ where, include: { tenant: { select: { name: true, planTier: true, businessType: true } } }, orderBy: { createdAt: "desc" }, take: pagination.limit, skip: pagination.offset }),
    db.zaiApiKey.count({ where }),
  ])
  return { rows, total }
}

export async function getKeyDetail(apiKeyId: string): Promise<any> {
  const apiKey = await db.zaiApiKey.findUnique({ where: { id: apiKeyId }, include: { tenant: { select: { name: true, planTier: true, businessType: true } } } })
  if (!apiKey) return null
  const [recentCalls, healthSnapshots, alerts] = await Promise.all([
    db.zaiApiKeyCallLog.findMany({ where: { apiKeyId }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.zaiApiKeyHealth.findMany({ where: { apiKeyId }, orderBy: { snapshotAt: "desc" }, take: 24 }),
    db.zaiApiKeyAlert.findMany({ where: { apiKeyId, status: "active" }, orderBy: { createdAt: "desc" }, take: 10 }),
  ])
  return { ...apiKey, recentCalls, healthSnapshots, alerts }
}

export async function getActiveKeyForTenant(tenantId: string): Promise<any> {
  const keys = await db.zaiApiKey.findMany({ where: { tenantId, status: "active" }, orderBy: { quotaUsagePercent: "asc" } })
  if (keys.length === 0) return null
  return keys[0] // Return the key with the most remaining quota
}

// ─── Key Lifecycle ────────────────────────────────────────────────────────

export async function rotateKey(adminCtx: any, apiKeyId: string, options?: { gracePeriodHours?: number }): Promise<{ newKey: any; plaintextKey: string; oldKeyStatus: string }> {
  const oldKey = await db.zaiApiKey.findUnique({ where: { id: apiKeyId } })
  if (!oldKey) throw new Error("Key not found")
  if (oldKey.status !== "active") throw new Error("Only active keys can be rotated")

  // Create new key with same settings
  const { apiKey: newKey, plaintextKey } = await provisionKey(oldKey.tenantId, {
    name: oldKey.name + " (Rotated)",
    scopes: JSON.parse(oldKey.scopesJson),
    rateLimitPerMin: oldKey.rateLimitPerMin,
    rateLimitPerHour: oldKey.rateLimitPerHour,
    rateLimitPerDay: oldKey.rateLimitPerDay,
    monthlySpendCapPaise: oldKey.monthlySpendCapPaise,
  }, adminCtx)

  // Mark old key as rotating
  await db.zaiApiKey.update({ where: { id: apiKeyId }, data: { status: "rotating", rotatedAt: new Date(), rotatedFromId: newKey.id } })

  // Schedule retirement after grace period
  const graceHours = options?.gracePeriodHours || 24
  setTimeout(async () => {
    try { await retireKey(apiKeyId) } catch {}
  }, graceHours * 60 * 60 * 1000)

  await db.zaiKeyProvisioningLog.create({
    data: { tenantId: oldKey.tenantId, apiKeyId: newKey.id, eventType: "rotated", triggeredBy: adminCtx.adminUserId, reason: `Rotated from key ${apiKeyId}`, previousKeyId: apiKeyId, newKeyId: newKey.id },
  })

  await db.zaiApiKeyAlert.create({
    data: { apiKeyId: newKey.id, tenantId: oldKey.tenantId, alertType: "key_rotated", severity: "info", title: "Key rotated", body: `New key provisioned. Old key ${maskKey({ keyPrefix: oldKey.keyPrefix } as any)} will be retired in ${graceHours}h.` },
  })

  return { newKey, plaintextKey, oldKeyStatus: "rotating" }
}

export async function revokeKey(adminCtx: any, apiKeyId: string, reason: string): Promise<void> {
  const key = await db.zaiApiKey.findUnique({ where: { id: apiKeyId } })
  if (!key) throw new Error("Key not found")
  await db.zaiApiKey.update({ where: { id: apiKeyId }, data: { status: "revoked", revokedAt: new Date(), revokedBy: adminCtx.adminUserId } })
  await db.zaiKeyProvisioningLog.create({ data: { tenantId: key.tenantId, apiKeyId, eventType: "revoked", triggeredBy: adminCtx.adminUserId, reason } })
  await db.zaiApiKeyAlert.create({ data: { apiKeyId, tenantId: key.tenantId, alertType: "key_revoked", severity: "critical", title: "Key revoked", body: reason } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "zai_key_revoke", targetType: "api_key", targetId: apiKeyId, reason, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function renewKey(adminCtx: any, apiKeyId: string, newExpiry: Date): Promise<void> {
  await db.zaiApiKey.update({ where: { id: apiKeyId }, data: { expiresAt: newExpiry } })
  await db.zaiKeyProvisioningLog.create({ data: { tenantId: (await db.zaiApiKey.findUnique({ where: { id: apiKeyId }, select: { tenantId: true } }))!.tenantId, apiKeyId, eventType: "renewed", triggeredBy: adminCtx.adminUserId, reason: `Renewed until ${newExpiry.toISOString()}` } })
}

export async function retireKey(apiKeyId: string): Promise<void> {
  await db.zaiApiKey.update({ where: { id: apiKeyId }, data: { status: "retired", retiredAt: new Date() } })
  const key = await db.zaiApiKey.findUnique({ where: { id: apiKeyId }, select: { tenantId: true } })
  if (key) await db.zaiKeyProvisioningLog.create({ data: { tenantId: key.tenantId, apiKeyId, eventType: "retired", triggeredBy: "system", reason: "Grace period expired" } })
}

export async function updateKeyLimits(adminCtx: any, apiKeyId: string, patch: { rateLimitPerMin?: number; rateLimitPerHour?: number; rateLimitPerDay?: number; monthlySpendCapPaise?: number }): Promise<void> {
  const data: any = {}
  if (patch.rateLimitPerMin !== undefined) data.rateLimitPerMin = patch.rateLimitPerMin
  if (patch.rateLimitPerHour !== undefined) data.rateLimitPerHour = patch.rateLimitPerHour
  if (patch.rateLimitPerDay !== undefined) data.rateLimitPerDay = patch.rateLimitPerDay
  if (patch.monthlySpendCapPaise !== undefined) data.monthlySpendCapPaise = patch.monthlySpendCapPaise
  await db.zaiApiKey.update({ where: { id: apiKeyId }, data })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "zai_key_update_limits", targetType: "api_key", targetId: apiKeyId, reason: "Updated key limits", metadata: patch, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

// ─── Usage Tracking ───────────────────────────────────────────────────────

export async function logCall(params: {
  tenantId: string; apiKeyId: string; endpoint: string; method: string;
  requestTokens: number; responseTokens: number; totalTokens: number;
  costPaise: number; statusCode: number; errorMessage?: string; durationMs: number;
  source: string; roleId?: string; copilotToolSlug?: string;
}): Promise<void> {
  await db.zaiApiKeyCallLog.create({
    data: {
      tenantId: params.tenantId, apiKeyId: params.apiKeyId, endpoint: params.endpoint, method: params.method,
      requestTokens: params.requestTokens, responseTokens: params.responseTokens, totalTokens: params.totalTokens,
      costPaise: params.costPaise, statusCode: params.statusCode, errorMessage: params.errorMessage || null,
      durationMs: params.durationMs, source: params.source, roleId: params.roleId || null, copilotToolSlug: params.copilotToolSlug || null,
    },
  })
  // Update key aggregates
  const updates: any = { lastCallAt: new Date(), callsToday: { increment: 1 }, callsThisMonth: { increment: 1 }, tokensToday: { increment: params.totalTokens }, tokensThisMonth: { increment: params.totalTokens }, costTodayPaise: { increment: params.costPaise }, costThisMonthPaise: { increment: params.costPaise } }
  if (params.statusCode >= 400) { updates.lastErrorAt = new Date(); updates.lastErrorMessage = params.errorMessage || `HTTP ${params.statusCode}` }
  await db.zaiApiKey.update({ where: { id: params.apiKeyId }, data: updates })
}

export async function getUsageSummary(apiKeyId: string, dateRange: { fromDate: Date; toDate: Date }): Promise<any> {
  const where = { apiKeyId, createdAt: { gte: dateRange.fromDate, lte: dateRange.toDate } }
  const [totalCalls, totalTokens, totalCost, errorCount, byEndpoint, byDay] = await Promise.all([
    db.zaiApiKeyCallLog.count({ where }),
    db.zaiApiKeyCallLog.aggregate({ where, _sum: { totalTokens: true } }),
    db.zaiApiKeyCallLog.aggregate({ where, _sum: { costPaise: true } }),
    db.zaiApiKeyCallLog.count({ where: { ...where, statusCode: { gte: 400 } } }),
    db.zaiApiKeyCallLog.groupBy({ by: ["endpoint"], where, _count: true, _sum: { totalTokens: true, costPaise: true } }),
    db.zaiApiKeyCallLog.groupBy({ by: ["createdAt"], where, _count: true, _sum: { totalTokens: true, costPaise: true } }),
  ])
  return { totalCalls, totalTokens: totalTokens._sum.totalTokens || 0, totalCostPaise: totalCost._sum.costPaise || 0, errorCount, avgLatencyMs: 0, byEndpoint, byDay }
}

export async function getUsageByTenant(tenantId: string, dateRange: { fromDate: Date; toDate: Date }): Promise<any> {
  const keys = await db.zaiApiKey.findMany({ where: { tenantId }, select: { id: true, name: true, keyPrefix: true } })
  const byKey: any[] = []
  for (const k of keys) {
    const usage = await getUsageSummary(k.id, dateRange)
    byKey.push({ ...k, ...usage })
  }
  const totalCalls = byKey.reduce((s, k) => s + k.totalCalls, 0)
  const totalCost = byKey.reduce((s, k) => s + k.totalCostPaise, 0)
  return { totalCalls, totalTokens: byKey.reduce((s, k) => s + k.totalTokens, 0), totalCostPaise: totalCost, byKey }
}

export async function getCostBreakdown(filters: { tenantId?: string; apiKeyId?: string; fromDate: Date; toDate: Date; groupBy: string }): Promise<any> {
  const where: any = { createdAt: { gte: filters.fromDate, lte: filters.toDate } }
  if (filters.tenantId) where.tenantId = filters.tenantId
  if (filters.apiKeyId) where.apiKeyId = filters.apiKeyId
  let groupBy: string[] = []
  if (filters.groupBy === "tenant") groupBy = ["tenantId"]
  else if (filters.groupBy === "key") groupBy = ["apiKeyId"]
  else if (filters.groupBy === "endpoint") groupBy = ["endpoint"]
  else if (filters.groupBy === "source") groupBy = ["source"]
  else if (filters.groupBy === "role") groupBy = ["roleId"]
  const rows = await db.zaiApiKeyCallLog.groupBy({ by: groupBy as any, where, _count: true, _sum: { totalTokens: true, costPaise: true } })
  const totalCostPaise = rows.reduce((s: number, r: any) => s + (r._sum.costPaise || 0), 0)
  return { rows, totalCostPaise }
}

// ─── Health Monitoring ────────────────────────────────────────────────────

export async function recordHealthSnapshot(apiKeyId: string): Promise<void> {
  const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000)
  const calls = await db.zaiApiKeyCallLog.findMany({ where: { apiKeyId, createdAt: { gte: fiveMinAgo } } })
  const totalCalls = calls.length
  const errorCalls = calls.filter(c => c.statusCode >= 400).length
  const errorRate = totalCalls > 0 ? (errorCalls / totalCalls) * 100 : 0
  const latencies = calls.map(c => c.durationMs).sort((a, b) => a - b)
  const avgLatency = latencies.length > 0 ? Math.round(latencies.reduce((s, l) => s + l, 0) / latencies.length) : 0
  const p95Latency = latencies.length > 0 ? latencies[Math.floor(latencies.length * 0.95)] || 0 : 0
  const tokensInWindow = calls.reduce((s, c) => s + c.totalTokens, 0)
  const costInWindow = calls.reduce((s, c) => s + c.costPaise, 0)
  const key = await db.zaiApiKey.findUnique({ where: { id: apiKeyId } })
  if (!key) return
  const quotaUsagePercent = key.monthlySpendCapPaise > 0 ? (key.costThisMonthPaise / key.monthlySpendCapPaise) * 100 : 0
  let status = "healthy"
  if (errorRate > 50) status = "down"
  else if (errorRate > 10) status = "degraded"
  if (quotaUsagePercent >= 100) status = "quota_exceeded"
  if (key.expiresAt && key.expiresAt < new Date()) status = "expired"

  await db.zaiApiKeyHealth.create({
    data: { apiKeyId, snapshotAt: new Date(), status, errorRate, avgLatencyMs: avgLatency, p95LatencyMs: p95Latency, callsInWindow: totalCalls, tokensInWindow, costInWindowPaise: costInWindow, quotaUsagePercent, rateLimitRemaining: 0, errorMessage: status !== "healthy" ? calls.find(c => c.errorMessage)?.errorMessage : null },
  })
  await db.zaiApiKey.update({ where: { id: apiKeyId }, data: { errorRate24h: errorRate, latencyP95Ms: p95Latency, quotaUsagePercent } })

  // Create alert if status changed to non-healthy
  if (status !== "healthy") {
    const existingAlert = await db.zaiApiKeyAlert.findFirst({ where: { apiKeyId, status: "active", alertType: status === "quota_exceeded" ? "quota_exceeded" : status === "down" ? "error_spike" : "error_spike" } })
    if (!existingAlert) {
      await db.zaiApiKeyAlert.create({
        data: { apiKeyId, tenantId: key.tenantId, alertType: status === "quota_exceeded" ? "quota_exceeded" : "error_spike", severity: status === "down" || status === "quota_exceeded" ? "critical" : "warning", title: `Key health: ${status}`, body: `Error rate: ${errorRate.toFixed(1)}%, P95 latency: ${p95Latency}ms, Quota: ${quotaUsagePercent.toFixed(1)}%` },
      })
    }
  }
}

export async function checkKeyHealth(apiKeyId: string): Promise<any> {
  const latest = await db.zaiApiKeyHealth.findFirst({ where: { apiKeyId }, orderBy: { snapshotAt: "desc" } })
  if (!latest) return { status: "unknown", errorRate: 0, latencyP95: 0, quotaUsage: 0, rateLimitRemaining: 0 }
  return { status: latest.status, errorRate: latest.errorRate, latencyP95: latest.p95LatencyMs, quotaUsage: latest.quotaUsagePercent, rateLimitRemaining: latest.rateLimitRemaining }
}

export async function getHealthDashboard(): Promise<any> {
  const keys = await db.zaiApiKey.findMany({ where: { status: "active" }, select: { id: true } })
  let healthy = 0, degraded = 0, down = 0, rateLimited = 0, quotaExceeded = 0, expired = 0
  for (const k of keys) {
    const health = await checkKeyHealth(k.id)
    switch (health.status) {
      case "healthy": healthy++; break
      case "degraded": degraded++; break
      case "down": down++; break
      case "rate_limited": rateLimited++; break
      case "quota_exceeded": quotaExceeded++; break
      case "expired": expired++; break
    }
  }
  return { healthy, degraded, down, rateLimited, quotaExceeded, expired, total: keys.length }
}

export async function healthCheckCron(): Promise<void> {
  const keys = await db.zaiApiKey.findMany({ where: { status: { in: ["active", "rotating"] } }, select: { id: true } })
  for (const k of keys) { try { await recordHealthSnapshot(k.id) } catch (e) { console.error("[zai-key] health check failed for key", k.id, e) } }
}

// ─── Rate Limiting ─────────────────────────────────────────────────────────

const rateLimitWindows = new Map<string, { count: number; resetAt: Date }>()

export async function checkRateLimit(apiKeyId: string): Promise<{ allowed: boolean; remaining: number; resetAt: Date }> {
  const key = await db.zaiApiKey.findUnique({ where: { id: apiKeyId } })
  if (!key) return { allowed: false, remaining: 0, resetAt: new Date() }

  const now = new Date()
  const windowKey = `${apiKeyId}:min:${now.getMinutes()}`
  const entry = rateLimitWindows.get(windowKey)
  if (entry) {
    if (entry.count >= key.rateLimitPerMin) return { allowed: false, remaining: 0, resetAt: entry.resetAt }
    entry.count++
  } else {
    const resetAt = new Date(now.getTime() + 60000)
    rateLimitWindows.set(windowKey, { count: 1, resetAt })
  }

  // Check daily limit
  if (key.callsToday >= key.rateLimitPerDay) {
    return { allowed: false, remaining: 0, resetAt: new Date(now.getTime() + 24 * 60 * 60 * 1000) }
  }

  // Check monthly spend cap
  if (key.costThisMonthPaise >= key.monthlySpendCapPaise) {
    return { allowed: false, remaining: 0, resetAt: new Date(now.getFullYear(), now.getMonth() + 1, 1) }
  }

  const remaining = key.rateLimitPerMin - (rateLimitWindows.get(windowKey)?.count || 0)
  return { allowed: true, remaining: Math.max(0, remaining), resetAt: new Date(now.getTime() + 60000) }
}

// ─── Alerting ──────────────────────────────────────────────────────────────

export async function listAlerts(filters: { apiKeyId?: string; tenantId?: string; alertType?: string; severity?: string; status?: string }, pagination: { limit: number; offset: number }): Promise<{ rows: any[]; total: number }> {
  const where: any = {}
  if (filters.apiKeyId) where.apiKeyId = filters.apiKeyId
  if (filters.tenantId) where.tenantId = filters.tenantId
  if (filters.alertType) where.alertType = filters.alertType
  if (filters.severity) where.severity = filters.severity
  if (filters.status) where.status = filters.status
  const [rows, total] = await Promise.all([
    db.zaiApiKeyAlert.findMany({ where, orderBy: { createdAt: "desc" }, take: pagination.limit, skip: pagination.offset, include: { } }),
    db.zaiApiKeyAlert.count({ where }),
  ])
  return { rows, total }
}

export async function acknowledgeAlert(adminCtx: any, alertId: string): Promise<void> {
  await db.zaiApiKeyAlert.update({ where: { id: alertId }, data: { status: "acknowledged", acknowledgedBy: adminCtx.adminUserId, acknowledgedAt: new Date() } })
}

export async function resolveAlert(adminCtx: any, alertId: string): Promise<void> {
  await db.zaiApiKeyAlert.update({ where: { id: alertId }, data: { status: "resolved", resolvedAt: new Date() } })
}

export async function alertCheckCron(): Promise<void> {
  const keys = await db.zaiApiKey.findMany({ where: { status: { in: ["active", "rotating"] } } })
  for (const key of keys) {
    // Check expired
    if (key.expiresAt && key.expiresAt < new Date()) {
      const existing = await db.zaiApiKeyAlert.findFirst({ where: { apiKeyId: key.id, alertType: "key_expired", status: "active" } })
      if (!existing) await db.zaiApiKeyAlert.create({ data: { apiKeyId: key.id, tenantId: key.tenantId, alertType: "key_expired", severity: "critical", title: "Key expired", body: `Key ${key.keyPrefix} has expired` } })
      await db.zaiApiKey.update({ where: { id: key.id }, data: { status: "expired" } })
    }
    // Check quota > 80%
    if (key.monthlySpendCapPaise > 0) {
      const usage = (key.costThisMonthPaise / key.monthlySpendCapPaise) * 100
      if (usage >= 80 && usage < 100) {
        const existing = await db.zaiApiKeyAlert.findFirst({ where: { apiKeyId: key.id, alertType: "spend_cap_reached", status: "active" } })
        if (!existing) await db.zaiApiKeyAlert.create({ data: { apiKeyId: key.id, tenantId: key.tenantId, alertType: "spend_cap_reached", severity: "warning", title: "Spend cap 80% reached", body: `Key ${key.keyPrefix} at ${usage.toFixed(1)}% of monthly cap` } })
      }
      if (usage >= 100) {
        const existing = await db.zaiApiKeyAlert.findFirst({ where: { apiKeyId: key.id, alertType: "quota_exceeded", status: "active" } })
        if (!existing) await db.zaiApiKeyAlert.create({ data: { apiKeyId: key.id, tenantId: key.tenantId, alertType: "quota_exceeded", severity: "critical", title: "Quota exceeded", body: `Key ${key.keyPrefix} has exceeded its monthly spend cap` } })
      }
    }
    // Check error rate > 10%
    if (key.errorRate24h > 10) {
      const existing = await db.zaiApiKeyAlert.findFirst({ where: { apiKeyId: key.id, alertType: "error_spike", status: "active" } })
      if (!existing) await db.zaiApiKeyAlert.create({ data: { apiKeyId: key.id, tenantId: key.tenantId, alertType: "error_spike", severity: "warning", title: "Error rate spike", body: `Key ${key.keyPrefix} has ${key.errorRate24h.toFixed(1)}% error rate in last 24h` } })
    }
    // Check latency > 5000ms
    if (key.latencyP95Ms > 5000) {
      const existing = await db.zaiApiKeyAlert.findFirst({ where: { apiKeyId: key.id, alertType: "latency_spike", status: "active" } })
      if (!existing) await db.zaiApiKeyAlert.create({ data: { apiKeyId: key.id, tenantId: key.tenantId, alertType: "latency_spike", severity: "warning", title: "Latency spike", body: `Key ${key.keyPrefix} has P95 latency of ${key.latencyP95Ms}ms` } })
    }
  }
}

// ─── Key-to-Tenant Mapping ────────────────────────────────────────────────

export async function getTenantKeys(tenantId: string): Promise<any[]> {
  return db.zaiApiKey.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } })
}

export async function getKeysByPlanTier(planTier: string): Promise<any[]> {
  const tenants = await db.tenant.findMany({ where: { planTier }, select: { id: true } })
  const tenantIds = tenants.map(t => t.id)
  return db.zaiApiKey.findMany({ where: { tenantId: { in: tenantIds }, status: "active" } })
}

// ─── Bulk Operations ───────────────────────────────────────────────────────

export async function bulkRotateKeys(adminCtx: any, filters: { planTier?: string; status?: string }): Promise<{ rotated: number; failed: number }> {
  let keys: any[] = []
  if (filters.planTier) keys = await getKeysByPlanTier(filters.planTier)
  else { const result = await listKeys({ status: filters.status || "active" }, { limit: 1000, offset: 0 }); keys = result.rows }
  let rotated = 0, failed = 0
  for (const k of keys) { try { await rotateKey(adminCtx, k.id); rotated++ } catch { failed++ } }
  return { rotated, failed }
}

export async function bulkUpdateSpendCaps(adminCtx: any, filters: { planTier?: string }, newCapPaise: number): Promise<{ updated: number }> {
  let keys: any[] = []
  if (filters.planTier) keys = await getKeysByPlanTier(filters.planTier)
  else { const result = await listKeys({ status: "active" }, { limit: 1000, offset: 0 }); keys = result.rows }
  for (const k of keys) await updateKeyLimits(adminCtx, k.id, { monthlySpendCapPaise: newCapPaise })
  return { updated: keys.length }
}

export async function bulkRevokeKeys(adminCtx: any, filters: { tenantId?: string; status?: string }, reason: string): Promise<{ revoked: number }> {
  const result = await listKeys({ tenantId: filters.tenantId, status: filters.status || "active" }, { limit: 1000, offset: 0 })
  for (const k of result.rows) await revokeKey(adminCtx, k.id, reason)
  return { revoked: result.rows.length }
}

// ─── Security ─────────────────────────────────────────────────────────────

export function maskKey(apiKey: any): string {
  if (!apiKey.keyPrefix) return "zai_live_???"
  return apiKey.keyPrefix + "..." + apiKey.keyPrefix.slice(-4)
}

export async function verifyKey(plaintextKey: string): Promise<any> {
  const hash = sha256(plaintextKey)
  const keys = await db.zaiApiKey.findMany({ where: { hashedKey: hash, status: "active" } })
  if (keys.length === 0) return null
  const key = keys[0]
  if (key.expiresAt && key.expiresAt < new Date()) return null
  const tenant = await db.tenant.findUnique({ where: { id: key.tenantId }, select: { id: true, name: true, planTier: true } })
  return { apiKey: key, tenant }
}

// ─── Usage Aggregation Cron ────────────────────────────────────────────────

export async function aggregateUsageCron(): Promise<void> {
  const keys = await db.zaiApiKey.findMany({ where: { status: { in: ["active", "rotating"] } } })
  const today = new Date()
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1)
  for (const key of keys) {
    const [todayAgg, monthAgg] = await Promise.all([
      db.zaiApiKeyCallLog.aggregate({ where: { apiKeyId: key.id, createdAt: { gte: startOfToday } }, _count: true, _sum: { totalTokens: true, costPaise: true } }),
      db.zaiApiKeyCallLog.aggregate({ where: { apiKeyId: key.id, createdAt: { gte: startOfMonth } }, _count: true, _sum: { totalTokens: true, costPaise: true } }),
    ])
    await db.zaiApiKey.update({
      where: { id: key.id },
      data: {
        callsToday: todayAgg._count || 0, tokensToday: todayAgg._sum.totalTokens || 0, costTodayPaise: todayAgg._sum.costPaise || 0,
        callsThisMonth: monthAgg._count || 0, tokensThisMonth: monthAgg._sum.totalTokens || 0, costThisMonthPaise: monthAgg._sum.costPaise || 0,
        quotaUsagePercent: key.monthlySpendCapPaise > 0 ? Math.min(100, ((monthAgg._sum.costPaise || 0) / key.monthlySpendCapPaise) * 100) : 0,
      },
    })
  }
}

export async function retireExpiredKeysCron(): Promise<void> {
  const expired = await db.zaiApiKey.findMany({ where: { status: "rotating" } })
  for (const key of expired) {
    if (key.rotatedAt) {
      const graceEnd = new Date(key.rotatedAt.getTime() + 24 * 60 * 60 * 1000)
      if (graceEnd < new Date()) await retireKey(key.id)
    }
  }
}

// ─── Cost computation ──────────────────────────────────────────────────────

export function computeCost(totalTokens: number): number {
  // ₹0.0001 per token (₹0.10 per 1000 tokens) — adjust based on actual ZAI pricing
  return Math.round(totalTokens * 0.01) // Returns paise (₹0.01 per token = 1 paise)
}

// ─── Tenant-scoped API key summary (for tenant detail page) ───────────────
// Returns everything the admin tenant detail page needs to display API key
// usage for a single tenant: keys list, aggregate usage today/this month,
// cost today/this month, tokens today/this month, quota usage, active alerts,
// health status per key.

export async function getTenantApiKeysSummary(tenantId: string): Promise<{
  tenantId: string
  totalKeys: number
  activeKeys: number
  rotatingKeys: number
  revokedKeys: number
  retiredKeys: number
  expiredKeys: number
  aggregate: {
    callsToday: number
    callsThisMonth: number
    tokensToday: number
    tokensThisMonth: number
    costTodayPaise: number
    costThisMonthPaise: number
    errorCount24h: number
    errorRate24h: number
  }
  keys: Array<{
    id: string
    name: string
    keyPrefix: string
    status: string
    scopes: string[]
    rateLimitPerMin: number
    rateLimitPerHour: number
    rateLimitPerDay: number
    monthlySpendCapPaise: number
    callsToday: number
    callsThisMonth: number
    tokensToday: number
    tokensThisMonth: number
    costTodayPaise: number
    costThisMonthPaise: number
    quotaUsagePercent: number
    errorRate24h: number
    latencyP95Ms: number
    lastCallAt: Date | null
    lastErrorAt: Date | null
    lastErrorMessage: string | null
    expiresAt: Date | null
    createdAt: Date
    rotatedAt: Date | null
    healthStatus: string
  }>
  activeAlerts: Array<{
    id: string
    apiKeyId: string
    alertType: string
    severity: string
    title: string
    body: string | null
    createdAt: Date
  }>
  recentCalls: Array<{
    id: string
    apiKeyId: string
    endpoint: string
    method: string
    totalTokens: number
    costPaise: number
    statusCode: number
    errorMessage: string | null
    durationMs: number
    source: string
    createdAt: Date
  }>
  byEndpoint: Array<{ endpoint: string; calls: number; tokens: number; costPaise: number }>
  bySource: Array<{ source: string; calls: number; tokens: number; costPaise: number }>
  byDay: Array<{ date: string; calls: number; tokens: number; costPaise: number }>
}> {
  const keys = await db.zaiApiKey.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
  })

  const totalKeys = keys.length
  const activeKeys = keys.filter((k) => k.status === "active").length
  const rotatingKeys = keys.filter((k) => k.status === "rotating").length
  const revokedKeys = keys.filter((k) => k.status === "revoked").length
  const retiredKeys = keys.filter((k) => k.status === "retired").length
  const expiredKeys = keys.filter((k) => k.status === "expired").length

  // Aggregate calls/tokens/cost across all keys for this tenant
  const startOfToday = new Date(new Date().setHours(0, 0, 0, 0))
  const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1)
  const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const last30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)

  const [todayAgg, monthAgg, error24hAgg, totalErrorAgg] = await Promise.all([
    db.zaiApiKeyCallLog.aggregate({
      where: { tenantId, createdAt: { gte: startOfToday } },
      _count: true,
      _sum: { totalTokens: true, costPaise: true },
    }),
    db.zaiApiKeyCallLog.aggregate({
      where: { tenantId, createdAt: { gte: startOfMonth } },
      _count: true,
      _sum: { totalTokens: true, costPaise: true },
    }),
    db.zaiApiKeyCallLog.count({
      where: { tenantId, createdAt: { gte: last24h }, statusCode: { gte: 400 } },
    }),
    db.zaiApiKeyCallLog.count({
      where: { tenantId, createdAt: { gte: last24h } },
    }),
  ])

  const errorRate24h = totalErrorAgg > 0 ? (error24hAgg / totalErrorAgg) * 100 : 0

  // Per-key health status (latest snapshot)
  const keysWithHealth: any[] = []
  for (const k of keys) {
    const latestHealth = await db.zaiApiKeyHealth.findFirst({
      where: { apiKeyId: k.id },
      orderBy: { snapshotAt: "desc" },
      select: { status: true },
    })
    keysWithHealth.push({
      id: k.id,
      name: k.name,
      keyPrefix: k.keyPrefix,
      status: k.status,
      scopes: JSON.parse(k.scopesJson || "[]"),
      rateLimitPerMin: k.rateLimitPerMin,
      rateLimitPerHour: k.rateLimitPerHour,
      rateLimitPerDay: k.rateLimitPerDay,
      monthlySpendCapPaise: k.monthlySpendCapPaise,
      callsToday: k.callsToday,
      callsThisMonth: k.callsThisMonth,
      tokensToday: k.tokensToday,
      tokensThisMonth: k.tokensThisMonth,
      costTodayPaise: k.costTodayPaise,
      costThisMonthPaise: k.costThisMonthPaise,
      quotaUsagePercent: k.quotaUsagePercent,
      errorRate24h: k.errorRate24h,
      latencyP95Ms: k.latencyP95Ms,
      lastCallAt: k.lastCallAt,
      lastErrorAt: k.lastErrorAt,
      lastErrorMessage: k.lastErrorMessage,
      expiresAt: k.expiresAt,
      createdAt: k.createdAt,
      rotatedAt: k.rotatedAt,
      healthStatus: latestHealth?.status || "unknown",
    })
  }

  // Active alerts for this tenant
  const activeAlerts = await db.zaiApiKeyAlert.findMany({
    where: { tenantId, status: "active" },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, apiKeyId: true, alertType: true, severity: true, title: true, body: true, createdAt: true },
  })

  // Recent calls (last 50)
  const recentCalls = await db.zaiApiKeyCallLog.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { id: true, apiKeyId: true, endpoint: true, method: true, totalTokens: true, costPaise: true, statusCode: true, errorMessage: true, durationMs: true, source: true, createdAt: true },
  })

  // Breakdowns
  const [byEndpointRows, bySourceRows, byDayRows] = await Promise.all([
    db.zaiApiKeyCallLog.groupBy({
      by: ["endpoint"],
      where: { tenantId, createdAt: { gte: last30d } },
      _count: true,
      _sum: { totalTokens: true, costPaise: true },
    }),
    db.zaiApiKeyCallLog.groupBy({
      by: ["source"],
      where: { tenantId, createdAt: { gte: last30d } },
      _count: true,
      _sum: { totalTokens: true, costPaise: true },
    }),
    db.zaiApiKeyCallLog.findMany({
      where: { tenantId, createdAt: { gte: last30d } },
      select: { createdAt: true, totalTokens: true, costPaise: true },
    }),
  ])

  const byDayMap = new Map<string, { calls: number; tokens: number; costPaise: number }>()
  for (const c of byDayRows) {
    const d = new Date(c.createdAt)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
    const existing = byDayMap.get(key) || { calls: 0, tokens: 0, costPaise: 0 }
    existing.calls += 1
    existing.tokens += c.totalTokens
    existing.costPaise += c.costPaise
    byDayMap.set(key, existing)
  }
  const byDay = Array.from(byDayMap.entries())
    .map(([date, v]) => ({ date, ...v }))
    .sort((a, b) => a.date.localeCompare(b.date))

  return {
    tenantId,
    totalKeys,
    activeKeys,
    rotatingKeys,
    revokedKeys,
    retiredKeys,
    expiredKeys,
    aggregate: {
      callsToday: todayAgg._count || 0,
      callsThisMonth: monthAgg._count || 0,
      tokensToday: (todayAgg._sum as any)?.totalTokens || 0,
      tokensThisMonth: (monthAgg._sum as any)?.totalTokens || 0,
      costTodayPaise: (todayAgg._sum as any)?.costPaise || 0,
      costThisMonthPaise: (monthAgg._sum as any)?.costPaise || 0,
      errorCount24h: error24hAgg,
      errorRate24h: Math.round(errorRate24h * 100) / 100,
    },
    keys: keysWithHealth,
    activeAlerts,
    recentCalls,
    byEndpoint: byEndpointRows.map((r: any) => ({ endpoint: r.endpoint, calls: r._count, tokens: r._sum.totalTokens || 0, costPaise: r._sum.costPaise || 0 })),
    bySource: bySourceRows.map((r: any) => ({ source: r.source, calls: r._count, tokens: r._sum.totalTokens || 0, costPaise: r._sum.costPaise || 0 })),
    byDay,
  }
}

