// ════════════════════════════════════════════════════════════════════════════
// PHASE 8 — EXTERNAL CONNECTOR SERVICE
//
// Pre-built push integrations to external systems. Each ExternalConnector
// row is a per-tenant configuration for one push target — a CRM (HubSpot,
// Zoho), a helpdesk (Freshdesk, Zendesk), a spreadsheet (Google Sheets), or
// a generic webhook URL.
//
// For Phase 8 the actual push is simulated by POSTing to a configurable URL
// in the connector's `config`. The real implementation would use the
// provider's official API (HubSpot contacts API, Freshdesk tickets API,
// Google Sheets API) — but the connector abstraction + the automation
// integration (`send_to_connector` action) is the same. A future phase can
// swap in real provider SDKs without changing any of the callers.
//
// The `config` JSON is provider-specific:
//   - crm:        { url, apiKey, listName? }
//   - helpdesk:   { url, apiKey, priority? }
//   - spreadsheet:{ url, sheetName? }
//   - generic:    { url, method?, headers? }
//
// The push payloads:
//   - pushTicketToConnector:    { type: "ticket", tenant_id, ticket: {...} }
//   - pushConversationToConnector: { type: "conversation", tenant_id, conversation: {...} }
//
// Every push records a ConnectorPushAudit row in the ChannelEvent table with
// eventType="connector_push" so there's a per-tenant audit trail.
//
// There is NO businessType gate. Every tenant can configure connectors.
// ════════════════════════════════════════════════════════════════════════════

import { db } from "./db"
import { logEvent } from "./api-helpers"

// ─── Types ──────────────────────────────────────────────────────────────────

export type ConnectorType = "crm" | "helpdesk" | "spreadsheet" | "generic"

export const ALL_CONNECTOR_TYPES: ConnectorType[] = ["crm", "helpdesk", "spreadsheet", "generic"]

export interface ConnectorConfig {
  // The push target URL — every connector type uses this.
  url: string
  // Optional API key sent as `Authorization: Bearer <apiKey>` (crm/helpdesk).
  apiKey?: string
  // crm: the list/contact-type label to attach on the remote side.
  listName?: string
  // helpdesk: the priority to set on the remote ticket (low|medium|high|urgent).
  priority?: string
  // spreadsheet: the sheet/tab name (defaults to "Tickets" or "Conversations").
  sheetName?: string
  // generic: the HTTP method (default POST) + optional custom headers.
  method?: string
  headers?: Record<string, string>
}

export interface CreateConnectorInput {
  type: ConnectorType
  name: string
  config: ConnectorConfig
}

export interface ConnectorSummary {
  id: string
  tenantId: string
  type: string
  name: string
  config: ConnectorConfig
  isActive: boolean
  createdAt: string
  updatedAt: string
}

export interface PushResult {
  ok: boolean
  status: "pushed" | "failed"
  responseCode: number | null
  responseBody: string | null
  error?: string
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function parseConfig(raw: string): ConnectorConfig {
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === "object") {
      return {
        url: parsed.url || "",
        apiKey: parsed.apiKey,
        listName: parsed.listName,
        priority: parsed.priority,
        sheetName: parsed.sheetName,
        method: parsed.method,
        headers: parsed.headers,
      }
    }
  } catch {
    // ignore
  }
  return { url: "" }
}

function serializeConnector(row: any): ConnectorSummary {
  return {
    id: row.id,
    tenantId: row.tenantId,
    type: row.type,
    name: row.name,
    config: parseConfig(row.config),
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function validateConfig(type: ConnectorType, config: ConnectorConfig): { valid: boolean; error?: string } {
  if (!config.url || typeof config.url !== "string") {
    return { valid: false, error: "config.url is required" }
  }
  if (!/^https?:\/\//i.test(config.url)) {
    return { valid: false, error: "config.url must start with http:// or https://" }
  }
  if (type === "helpdesk" && config.priority && !["low", "medium", "high", "urgent"].includes(config.priority)) {
    return { valid: false, error: "helpdesk priority must be low|medium|high|urgent" }
  }
  return { valid: true }
}

// ─── Create a connector ────────────────────────────────────────────────────

export async function createConnector(
  tenantId: string,
  data: CreateConnectorInput,
): Promise<ConnectorSummary> {
  const name = (data.name || "").trim()
  if (!name) throw new Error("Connector name is required")
  if (!ALL_CONNECTOR_TYPES.includes(data.type)) {
    throw new Error(`Invalid connector type: ${data.type}`)
  }
  const validation = validateConfig(data.type, data.config)
  if (!validation.valid) throw new Error(validation.error || "Invalid config")

  const row = await db.externalConnector.create({
    data: {
      tenantId,
      type: data.type,
      name,
      config: JSON.stringify(data.config),
      isActive: true,
    },
  })
  return serializeConnector(row)
}

// ─── List connectors ────────────────────────────────────────────────────────

export async function listConnectors(
  tenantId: string,
  filters: { type?: string; isActive?: boolean } = {},
): Promise<ConnectorSummary[]> {
  const where: any = { tenantId }
  if (filters.type) where.type = filters.type
  if (filters.isActive !== undefined) where.isActive = filters.isActive
  const rows = await db.externalConnector.findMany({
    where,
    orderBy: { createdAt: "desc" },
  })
  return rows.map(serializeConnector)
}

// ─── Delete a connector ──────────────────────────────────────────────────────

export async function deleteConnector(tenantId: string, connectorId: string): Promise<void> {
  const existing = await db.externalConnector.findFirst({
    where: { id: connectorId, tenantId },
    select: { id: true },
  })
  if (!existing) throw new Error("Connector not found")
  await db.externalConnector.delete({ where: { id: connectorId } })
}

// ─── Push a ticket to a connector ────────────────────────────────────────────
//
// Resolves the connector + the ticket (with linked conversation + contact),
// builds a provider-appropriate payload, POSTs to the configured URL, and
// records the audit event.
//
// For `crm` connectors: pushes as a contact/lead (name + phone + ticket
// title as the lead subject).
// For `helpdesk` connectors: pushes as an external ticket (title +
// description + priority).
// For `spreadsheet` connectors: appends a row (id + title + status + createdAt).
// For `generic` connectors: POSTs the raw ticket payload.

export async function pushTicketToConnector(
  tenantId: string,
  connectorId: string,
  ticketId: string,
): Promise<PushResult> {
  const connector = await db.externalConnector.findFirst({
    where: { id: connectorId, tenantId, isActive: true },
  })
  if (!connector) return fail("Connector not found or inactive")

  const ticket = await db.ticket.findFirst({
    where: { id: ticketId, tenantId },
    include: {
      contact: { select: { id: true, name: true, phone: true, email: true } },
      conversation: { select: { id: true, channel: true } },
    },
  })
  if (!ticket) return fail("Ticket not found")

  const config = parseConfig(connector.config)
  const payload = buildTicketPayload(connector.type, ticket, config)

  const result = await httpPush(config, payload)
  await auditPush(tenantId, connector, "ticket", ticket.id, result)
  return result
}

/** Variant that accepts a serialized ticket object directly — used by the
 *  automation-engine send_to_connector action when the ticket row is already
 *  loaded (avoids a second DB read). */
export async function pushTicketObjectToConnector(
  tenantId: string,
  connectorId: string,
  ticket: {
    id: string
    ticketNumber: string
    title: string
    description: string | null
    status: string
    priority: string
    channel: string | null
    contactId: string | null
  },
): Promise<PushResult> {
  const connector = await db.externalConnector.findFirst({
    where: { id: connectorId, tenantId, isActive: true },
  })
  if (!connector) return fail("Connector not found or inactive")

  const config = parseConfig(connector.config)
  const contact = ticket.contactId
    ? await db.contact.findFirst({
        where: { id: ticket.contactId, tenantId },
        select: { id: true, name: true, phone: true, email: true },
      })
    : null

  const fullTicket: any = { ...ticket, contact }
  const payload = buildTicketPayload(connector.type, fullTicket, config)
  const result = await httpPush(config, payload)
  await auditPush(tenantId, connector, "ticket", ticket.id, result)
  return result
}

// ─── Push a conversation to a connector ──────────────────────────────────────
//
// Resolves the connector + the conversation + the most recent few messages +
// the contact, builds a payload, POSTs, audits.

export async function pushConversationToConnector(
  tenantId: string,
  connectorId: string,
  conversationId: string,
): Promise<PushResult> {
  const connector = await db.externalConnector.findFirst({
    where: { id: connectorId, tenantId, isActive: true },
  })
  if (!connector) return fail("Connector not found or inactive")

  const conversation = await db.conversation.findFirst({
    where: { id: conversationId, tenantId },
    include: {
      contact: { select: { id: true, name: true, phone: true, email: true, handle: true } },
      connectedChannel: { select: { id: true, type: true, label: true } },
      messages: {
        orderBy: { createdAt: "desc" },
        take: 10,
        select: { id: true, role: true, content: true, createdAt: true, senderType: true },
      },
    },
  })
  if (!conversation) return fail("Conversation not found")

  const config = parseConfig(connector.config)
  const payload = buildConversationPayload(connector.type, conversation, config)
  const result = await httpPush(config, payload)
  await auditPush(tenantId, connector, "conversation", conversation.id, result)
  return result
}

/** Variant that accepts a serialized conversation object directly. */
export async function pushConversationObjectToConnector(
  tenantId: string,
  connectorId: string,
  conversation: {
    id: string
    channel: string
    sessionId: string
    messageCount: number
    escalated: boolean
  },
): Promise<PushResult> {
  const connector = await db.externalConnector.findFirst({
    where: { id: connectorId, tenantId, isActive: true },
  })
  if (!connector) return fail("Connector not found or inactive")

  const config = parseConfig(connector.config)
  const payload: any = {
    type: "conversation",
    tenant_id: tenantId,
    connector_id: connectorId,
    connector_type: connector.type,
    conversation: {
      id: conversation.id,
      channel: conversation.channel,
      sessionId: conversation.sessionId,
      messageCount: conversation.messageCount,
      escalated: conversation.escalated,
    },
  }
  const result = await httpPush(config, payload)
  await auditPush(tenantId, connector, "conversation", conversation.id, result)
  return result
}

// ─── Payload builders (per connector type) ─────────────────────────────────

function buildTicketPayload(connectorType: string, ticket: any, config: ConnectorConfig): Record<string, any> {
  const baseTicket: any = {
    id: ticket.id,
    ticketNumber: ticket.ticketNumber,
    title: ticket.title,
    description: ticket.description,
    status: ticket.status,
    priority: ticket.priority,
    channel: ticket.channel,
    openedAt: ticket.openedAt ? ticket.openedAt.toISOString?.() ?? ticket.openedAt : null,
  }
  const contact = ticket.contact
    ? {
        id: ticket.contact.id,
        name: ticket.contact.name,
        phone: ticket.contact.phone,
        email: ticket.contact.email,
      }
    : null

  switch (connectorType) {
    case "crm":
      // CRM: push as a contact + lead. The receiving CRM creates a contact
      // record + tags the lead with the ticket's title as the lead subject.
      return {
        type: "ticket",
        connector_type: "crm",
        tenant_id: ticket.tenantId,
        contact,
        lead: {
          subject: ticket.title,
          description: ticket.description,
          source: "mindstack",
        },
        listName: config.listName || "MindStack Leads",
      }
    case "helpdesk":
      // Helpdesk: push as an external ticket. The priority field is mapped
      // from the connector config (override) or the ticket's own priority.
      return {
        type: "ticket",
        connector_type: "helpdesk",
        tenant_id: ticket.tenantId,
        external_ticket: {
          subject: ticket.title,
          description: ticket.description || ticket.title,
          priority: config.priority || ticket.priority,
          status: ticket.status,
          requester: contact,
        },
      }
    case "spreadsheet":
      // Spreadsheet: a single row with the high-level ticket fields.
      return {
        type: "ticket",
        connector_type: "spreadsheet",
        tenant_id: ticket.tenantId,
        sheet: config.sheetName || "Tickets",
        row: {
          ticketNumber: ticket.ticketNumber,
          title: ticket.title,
          status: ticket.status,
          priority: ticket.priority,
          channel: ticket.channel || "",
          customerName: contact?.name || "",
          customerPhone: contact?.phone || "",
        },
      }
    case "generic":
    default:
      // Generic: the raw ticket payload.
      return {
        type: "ticket",
        connector_type: "generic",
        tenant_id: ticket.tenantId,
        ticket: baseTicket,
        contact,
      }
  }
}

function buildConversationPayload(
  connectorType: string,
  conversation: any,
  config: ConnectorConfig,
): Record<string, any> {
  const messages = (conversation.messages || []).map((m: any) => ({
    role: m.role,
    content: m.content,
    senderType: m.senderType,
    createdAt: m.createdAt.toISOString(),
  }))
  const contact = conversation.contact
    ? {
        id: conversation.contact.id,
        name: conversation.contact.name,
        phone: conversation.contact.phone,
        email: conversation.contact.email,
        handle: conversation.contact.handle,
      }
    : null

  switch (connectorType) {
    case "crm":
      return {
        type: "conversation",
        connector_type: "crm",
        tenant_id: conversation.tenantId,
        contact,
        conversation_summary: {
          channel: conversation.channel,
          messageCount: conversation.messageCount,
          escalated: conversation.escalated,
          lastMessageAt: conversation.lastMessageAt?.toISOString?.() ?? null,
        },
        listName: config.listName || "MindStack Conversations",
      }
    case "helpdesk":
      return {
        type: "conversation",
        connector_type: "helpdesk",
        tenant_id: conversation.tenantId,
        conversation: {
          id: conversation.id,
          channel: conversation.channel,
          messageCount: conversation.messageCount,
          escalated: conversation.escalated,
        },
        recent_messages: messages.slice(0, 5),
      }
    case "spreadsheet":
      return {
        type: "conversation",
        connector_type: "spreadsheet",
        tenant_id: conversation.tenantId,
        sheet: config.sheetName || "Conversations",
        row: {
          conversationId: conversation.id,
          channel: conversation.channel,
          messageCount: conversation.messageCount,
          escalated: conversation.escalated,
          customerName: contact?.name || "",
          customerPhone: contact?.phone || "",
        },
      }
    case "generic":
    default:
      return {
        type: "conversation",
        connector_type: "generic",
        tenant_id: conversation.tenantId,
        conversation: {
          id: conversation.id,
          channel: conversation.channel,
          messageCount: conversation.messageCount,
          escalated: conversation.escalated,
        },
        contact,
        recent_messages: messages,
      }
  }
}

// ─── HTTP push (the actual POST) ───────────────────────────────────────────

async function httpPush(
  config: ConnectorConfig,
  payload: Record<string, any>,
): Promise<PushResult> {
  const method = (config.method || "POST").toUpperCase()
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-MindStack-Source": "connector",
    ...(config.headers || {}),
  }
  if (config.apiKey) {
    headers["Authorization"] = `Bearer ${config.apiKey}`
  }

  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 15_000)
    try {
      const res = await fetch(config.url, {
        method,
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      const body = await res.text().catch(() => null)
      if (res.status >= 200 && res.status < 300) {
        return {
          ok: true,
          status: "pushed",
          responseCode: res.status,
          responseBody: body ? truncate(body) : null,
        }
      }
      return {
        ok: false,
        status: "failed",
        responseCode: res.status,
        responseBody: body ? truncate(body) : null,
        error: `non-2xx response: ${res.status}`,
      }
    } finally {
      clearTimeout(timeout)
    }
  } catch (e: any) {
    return {
      ok: false,
      status: "failed",
      responseCode: null,
      responseBody: null,
      error: e?.message || String(e),
    }
  }
}

function truncate(s: string): string {
  if (!s) return s
  if (s.length <= 1024) return s
  return s.slice(0, 1024) + "…[truncated]"
}

function fail(error: string): PushResult {
  return { ok: false, status: "failed", responseCode: null, responseBody: null, error }
}

// ─── Audit trail (ChannelEvent with eventType="connector_push") ────────────

async function auditPush(
  tenantId: string,
  connector: any,
  entityType: "ticket" | "conversation",
  entityId: string,
  result: PushResult,
): Promise<void> {
  try {
    // Find any connected channel for the tenant to attach the event to
    // (ChannelEvent requires connectedChannelId-or-null + channelType).
    const channel = await db.connectedChannel.findFirst({
      where: { tenantId },
      select: { id: true, type: true },
    })
    await db.channelEvent.create({
      data: {
        tenantId,
        connectedChannelId: channel?.id || null,
        channelType: channel?.type || "website",
        eventType: "connector_push",
        eventData: JSON.stringify({
          connector_id: connector.id,
          connector_type: connector.type,
          connector_name: connector.name,
          entity_type: entityType,
          entity_id: entityId,
          ok: result.ok,
          response_code: result.responseCode,
          error: result.error,
        }),
      },
    })
    // Also log to analytics for the dashboard's connector-activity widget.
    await logEvent({
      tenantId,
      eventType: "connector_push",
      properties: {
        connector_id: connector.id,
        connector_type: connector.type,
        entity_type: entityType,
        entity_id: entityId,
        ok: result.ok,
        response_code: result.responseCode,
      },
    })
  } catch (e) {
    console.error("[connector-service] auditPush failed:", e)
  }
}
