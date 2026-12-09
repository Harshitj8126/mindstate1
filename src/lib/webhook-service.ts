// ════════════════════════════════════════════════════════════════════════════
// PHASE 8 — WEBHOOK SERVICE
//
// CRUD + delivery inspection for outbound webhook subscriptions. The actual
// delivery mechanics (HMAC signing, retries, scheduler sweep) live in
// `event-emitter.ts`; this file is the management API the dashboard + the
// developer API routes call into.
//
// There is NO businessType gate. Every tenant can register webhooks.
// ════════════════════════════════════════════════════════════════════════════

import { db } from "./db"
import { randomBytes } from "crypto"
import { emitEvent, deliverWebhook, retryWebhookDelivery } from "./event-emitter"
import { ALL_EVENT_TYPES, getEventTypes } from "./event-emitter"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface WebhookEndpointSummary {
  id: string
  tenantId: string
  url: string
  name: string | null
  eventTypes: string[]
  isActive: boolean
  totalDelivered: number
  totalFailed: number
  lastDeliveryAt: string | null
  createdAt: string
  updatedAt: string
}

export interface WebhookDeliveryRow {
  id: string
  tenantId: string
  webhookEndpointId: string
  eventType: string
  payload: Record<string, unknown>
  status: string
  responseCode: number | null
  responseBody: string | null
  attempts: number
  maxAttempts: number
  nextRetryAt: string | null
  deliveredAt: string | null
  failedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface RegisterWebhookInput {
  url: string
  name?: string | null
  eventTypes: string[]
}

export interface UpdateWebhookInput {
  url?: string
  name?: string | null
  eventTypes?: string[]
  isActive?: boolean
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function genSecret(): string {
  // 32 random bytes hex = 64 chars — plenty for HMAC-SHA256.
  return randomBytes(32).toString("hex")
}

function parseEventTypes(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === "string")
  } catch {
    // ignore
  }
  return []
}

function serializeEndpoint(row: any): WebhookEndpointSummary {
  return {
    id: row.id,
    tenantId: row.tenantId,
    url: row.url,
    name: row.name,
    eventTypes: parseEventTypes(row.eventTypes),
    isActive: row.isActive,
    totalDelivered: row.totalDelivered,
    totalFailed: row.totalFailed,
    lastDeliveryAt: row.lastDeliveryAt ? row.lastDeliveryAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function serializeDelivery(row: any): WebhookDeliveryRow {
  let payload: Record<string, unknown> = {}
  try {
    payload = row.payload ? JSON.parse(row.payload) : {}
  } catch {
    // keep empty on parse failure
  }
  return {
    id: row.id,
    tenantId: row.tenantId,
    webhookEndpointId: row.webhookEndpointId,
    eventType: row.eventType,
    payload,
    status: row.status,
    responseCode: row.responseCode,
    responseBody: row.responseBody,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    nextRetryAt: row.nextRetryAt ? row.nextRetryAt.toISOString() : null,
    deliveredAt: row.deliveredAt ? row.deliveredAt.toISOString() : null,
    failedAt: row.failedAt ? row.failedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function validateEventTypes(eventTypes: string[]): { valid: boolean; invalid: string[] } {
  const invalid: string[] = []
  for (const t of eventTypes) {
    if (t === "*") continue
    if (!ALL_EVENT_TYPES.includes(t)) invalid.push(t)
  }
  return { valid: invalid.length === 0, invalid }
}

// ─── Register a new webhook endpoint ────────────────────────────────────────

export async function registerWebhook(
  tenantId: string,
  data: RegisterWebhookInput,
): Promise<{ endpoint: WebhookEndpointSummary; secret: string }> {
  const url = (data.url || "").trim()
  if (!url) throw new Error("Webhook URL is required")
  if (!/^https?:\/\//i.test(url)) throw new Error("Webhook URL must start with http:// or https://")

  const eventTypes = Array.isArray(data.eventTypes) ? data.eventTypes : []
  if (eventTypes.length === 0) throw new Error("At least one event type is required")
  const validation = validateEventTypes(eventTypes)
  if (!validation.valid) {
    throw new Error(`Invalid event types: ${validation.invalid.join(", ")}`)
  }

  const secret = genSecret()
  const endpoint = await db.webhookEndpoint.create({
    data: {
      tenantId,
      url,
      name: data.name?.trim() || null,
      eventTypes: JSON.stringify(eventTypes),
      secret,
      isActive: true,
    },
  })

  return { endpoint: serializeEndpoint(endpoint), secret }
}

// ─── List all webhook endpoints for a tenant ────────────────────────────────

export async function listWebhooks(tenantId: string): Promise<WebhookEndpointSummary[]> {
  const rows = await db.webhookEndpoint.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
  })
  return rows.map(serializeEndpoint)
}

// ─── Get a single webhook endpoint detail (with delivery stats) ────────────

export interface WebhookEndpointDetail extends WebhookEndpointSummary {
  recentDeliveries: WebhookDeliveryRow[]
  recentDelivered: number
  recentFailed: number
  recentRetrying: number
}

export async function getWebhook(
  tenantId: string,
  endpointId: string,
): Promise<WebhookEndpointDetail | null> {
  const row = await db.webhookEndpoint.findFirst({
    where: { id: endpointId, tenantId },
  })
  if (!row) return null

  // Recent deliveries (latest 20) for the detail view.
  const recent = await db.webhookDelivery.findMany({
    where: { tenantId, webhookEndpointId: endpointId },
    orderBy: { createdAt: "desc" },
    take: 20,
  })

  // Last 24h stats.
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const recentAll = await db.webhookDelivery.findMany({
    where: { tenantId, webhookEndpointId: endpointId, createdAt: { gte: since } },
    select: { status: true },
  })
  const recentDelivered = recentAll.filter((d) => d.status === "delivered").length
  const recentFailed = recentAll.filter((d) => d.status === "failed").length
  const recentRetrying = recentAll.filter((d) => d.status === "retrying").length

  return {
    ...serializeEndpoint(row),
    recentDeliveries: recent.map(serializeDelivery),
    recentDelivered,
    recentFailed,
    recentRetrying,
  }
}

// ─── Update a webhook endpoint ──────────────────────────────────────────────

export async function updateWebhook(
  tenantId: string,
  endpointId: string,
  data: UpdateWebhookInput,
): Promise<WebhookEndpointSummary> {
  const existing = await db.webhookEndpoint.findFirst({
    where: { id: endpointId, tenantId },
    select: { id: true },
  })
  if (!existing) throw new Error("Webhook endpoint not found")

  const update: any = {}
  if (data.url !== undefined) {
    const url = data.url.trim()
    if (!url) throw new Error("Webhook URL cannot be empty")
    if (!/^https?:\/\//i.test(url)) throw new Error("Webhook URL must start with http:// or https://")
    update.url = url
  }
  if (data.name !== undefined) update.name = data.name?.trim() || null
  if (data.eventTypes !== undefined) {
    if (!Array.isArray(data.eventTypes) || data.eventTypes.length === 0) {
      throw new Error("At least one event type is required")
    }
    const validation = validateEventTypes(data.eventTypes)
    if (!validation.valid) {
      throw new Error(`Invalid event types: ${validation.invalid.join(", ")}`)
    }
    update.eventTypes = JSON.stringify(data.eventTypes)
  }
  if (data.isActive !== undefined) update.isActive = !!data.isActive

  const updated = await db.webhookEndpoint.update({
    where: { id: endpointId },
    data: update,
  })
  return serializeEndpoint(updated)
}

// ─── Delete a webhook endpoint ──────────────────────────────────────────────

export async function deleteWebhook(tenantId: string, endpointId: string): Promise<void> {
  const existing = await db.webhookEndpoint.findFirst({
    where: { id: endpointId, tenantId },
    select: { id: true },
  })
  if (!existing) throw new Error("Webhook endpoint not found")
  await db.webhookEndpoint.delete({ where: { id: endpointId } })
}

// ─── Test a webhook endpoint ────────────────────────────────────────────────
// Sends a synthetic "test" event to the endpoint. Returns the delivery result
// so the UI can show "✓ delivered (200)" or "✗ failed (500)".

export async function testWebhook(
  tenantId: string,
  endpointId: string,
): Promise<{ delivery: WebhookDeliveryRow; result: Awaited<ReturnType<typeof deliverWebhook>> }> {
  const endpoint = await db.webhookEndpoint.findFirst({
    where: { id: endpointId, tenantId },
  })
  if (!endpoint) throw new Error("Webhook endpoint not found")

  // Create the delivery row directly (bypassing emitEvent so we control the
  // exact payload shape — emitEvent always adds event_type/timestamp/tenant_id).
  const payload = {
    event_type: "test",
    timestamp: new Date().toISOString(),
    tenant_id: tenantId,
    data: {
      message: "This is a test event from MindStack AI.",
      endpoint_id: endpointId,
      endpoint_name: endpoint.name,
    },
  }
  const delivery = await db.webhookDelivery.create({
    data: {
      tenantId,
      webhookEndpointId: endpointId,
      eventType: "test",
      payload: JSON.stringify(payload),
      status: "pending",
      attempts: 0,
      maxAttempts: 1, // test events don't retry — one-shot
    },
  })

  const result = await deliverWebhook(delivery.id)
  const refreshed = await db.webhookDelivery.findUnique({ where: { id: delivery.id } })
  return {
    delivery: refreshed ? serializeDelivery(refreshed) : serializeDelivery(delivery),
    result,
  }
}

// ─── List deliveries (optionally filtered) ──────────────────────────────────

export async function listDeliveries(
  tenantId: string,
  filters: {
    endpointId?: string
    status?: string
    eventType?: string
    page?: number
    pageSize?: number
  } = {},
): Promise<{
  deliveries: WebhookDeliveryRow[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}> {
  const page = Math.max(1, filters.page || 1)
  const pageSize = Math.min(100, Math.max(1, filters.pageSize || 50))

  const where: any = { tenantId }
  if (filters.endpointId) where.webhookEndpointId = filters.endpointId
  if (filters.status) where.status = filters.status
  if (filters.eventType) where.eventType = filters.eventType

  const [rows, total] = await Promise.all([
    db.webhookDelivery.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.webhookDelivery.count({ where }),
  ])

  return {
    deliveries: rows.map(serializeDelivery),
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  }
}

// ─── Retry a failed delivery manually ───────────────────────────────────────

export async function retryDelivery(
  tenantId: string,
  deliveryId: string,
): Promise<{ delivery: WebhookDeliveryRow; result: Awaited<ReturnType<typeof retryWebhookDelivery>> }> {
  const existing = await db.webhookDelivery.findFirst({
    where: { id: deliveryId, tenantId },
    select: { id: true },
  })
  if (!existing) throw new Error("Delivery not found")
  const result = await retryWebhookDelivery(deliveryId)
  const refreshed = await db.webhookDelivery.findUnique({ where: { id: deliveryId } })
  return {
    delivery: refreshed ? serializeDelivery(refreshed) : (null as any),
    result,
  }
}

// ─── Event type catalogue (re-exported for the API routes) ──────────────────

export { getEventTypes, ALL_EVENT_TYPES }
