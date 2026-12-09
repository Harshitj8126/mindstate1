// ─── Channel Connection Layer — Phase 1 ────────────────────────────────────
// Unified lifecycle service for WhatsApp QR-linked numbers, Instagram OAuth
// accounts, and website widgets. Every ConnectedChannel row represents ONE
// connection (one WhatsApp number, one IG account, or one widget/chatbot).
// Conversation rows are tagged with connectedChannelId so the unified inbox
// can filter by source without re-deriving it.
//
// Design notes (vision-aligned):
//   - WhatsApp QR lane = functional Phase-1 simulation. The QR encodes a real
//     JSON payload (sessionId + tenantId + type + expiry) that the frontend
//     renders as an actual scannable image. The "scan" is confirmed manually
//     by the owner entering their phone number — this is the right Phase-1
//     trade-off per the "genuinely demoable" ground rule. A production build
//     would replace `generateWhatsAppQR` + `confirmWhatsAppConnection` with
//     the Baileys Multi-Device protocol; the schema + state machine below
//     are already shaped to drop in Baileys with no UI changes.
//   - Instagram OAuth = real Meta OAuth URL when INSTAGRAM_CLIENT_ID is set,
//     otherwise a clearly-labelled local callback URL with a clear "Meta app
//     configuration required" message. The callback handler simulates a token
//     exchange + creates the ConnectedChannel row so the demo flow works
//     end-to-end without a real Meta app.
//   - Sync = simulated for Phase 1. startSync kicks off a ScheduledJob that
//     counts existing conversations for the connected phone number and
//     walks syncProgress from 0 → syncTotal in steps. Real implementations
//     would pull existing chats via the WhatsApp Multi-Device API or the IG
//     Graph API.
//   - Every state transition logs a ChannelEvent. This is the substrate for
//     Phase 3 automation hooks (e.g. "if a channel goes from connected →
//     needs_attention, page the on-call human").

import { db } from "./db"
import { logEvent } from "./api-helpers"
import { checkConnectedChannelsLimit } from "./usage-service-v2"

// ─── Types ──────────────────────────────────────────────────────────────────

export type ChannelType = "whatsapp_qr" | "instagram" | "website" | "whatsapp_business"
export type ChannelStatus = "not_connected" | "connecting" | "connected" | "needs_attention"
export type ChannelEventType =
  | "connected"
  | "disconnected"
  | "qr_generated"
  | "qr_scanned"
  | "qr_expired"
  | "sync_started"
  | "sync_progress"
  | "sync_completed"
  | "sync_failed"
  | "message_received"
  | "message_sent"
  | "message_status"
  | "error"
  | "reconnecting"

export interface QRCodePayload {
  qrString: string // the string the frontend encodes into a QR image
  sessionId: string // uuid — also persisted on the channel row for the polling lookups
  sessionInfo: {
    tenantId: string
    channelId: string
    type: "whatsapp_qr"
  }
  expiresAt: string // ISO timestamp
}

export interface ChannelHealth {
  id: string
  type: ChannelType
  status: ChannelStatus
  statusDetail: string | null
  lastConnectedAt: string | null
  lastDisconnectedAt: string | null
  lastHealthCheckAt: string | null
  syncStatus: string | null
  syncProgress: number | null
  syncTotal: number | null
}

export interface ChannelListItem extends ChannelHealth {
  label: string | null
  phoneNumber: string | null
  accountId: string | null
  accountUsername: string | null
  chatbotId: string | null
  createdAt: string
  updatedAt: string
}

// QR expiry — 60 seconds per the spec ("the owner has 60 seconds to scan").
// Exported so tests can drive an artificial expiry by editing the row.
export const QR_TTL_MS = 60 * 1000

// ─── Helpers ────────────────────────────────────────────────────────────────

function uuid(): string {
  // Bun / Node 18+ both expose globalThis.crypto.randomUUID
  return (globalThis.crypto as { randomUUID?: () => string }).randomUUID?.()
    || `uuid_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

function asISO(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null
}

function isQRExpired(qrGeneratedAt: Date | null, ttlMs = QR_TTL_MS): boolean {
  if (!qrGeneratedAt) return true
  return Date.now() - qrGeneratedAt.getTime() > ttlMs
}

// Build the QR payload that the frontend will render as an actual scannable QR
// image. The string is a JSON envelope so a future Baileys swap can replace the
// inner payload with the real WhatsApp Multi-Device protocol QR string while
// keeping the outer envelope identical (frontend code stays the same).
function buildQRPayload(tenantId: string, channelId: string): QRCodePayload {
  const sessionId = uuid()
  const expiresAt = new Date(Date.now() + QR_TTL_MS)
  const envelope = {
    sessionId,
    tenantId,
    type: "whatsapp_qr",
    channelId,
    expiresAt: expiresAt.toISOString(),
  }
  return {
    qrString: JSON.stringify(envelope),
    sessionId,
    sessionInfo: { tenantId, channelId, type: "whatsapp_qr" },
    expiresAt: expiresAt.toISOString(),
  }
}

// ─── Channel event logging ──────────────────────────────────────────────────
// Single write point so every channel state transition creates a ChannelEvent
// row. Phase 3 automation hooks subscribe to ChannelEvent rows to trigger
// rules ("if channel disconnects → page owner").
//
// ─── Phase 8 — emitEvent bridge ──────────────────────────────────────────────
// The three lifecycle event types (`connected`, `disconnected`, `qr_expired`
// as needs_reauth) ALSO fire `emitEvent` so subscribed webhook endpoints
// receive them. Other eventTypes (qr_generated, sync_started, etc.) are
// internal-only and don't fire webhooks.

export async function logChannelEvent(
  tenantId: string,
  channelId: string | null,
  channelType: ChannelType,
  eventType: ChannelEventType,
  eventData?: Record<string, unknown>,
): Promise<void> {
  try {
    await db.channelEvent.create({
      data: {
        tenantId,
        connectedChannelId: channelId,
        channelType,
        eventType,
        eventData: eventData ? JSON.stringify(eventData) : null,
      },
    })
  } catch (e) {
    console.error("[channel-service] failed to log ChannelEvent:", e)
  }

  // ─── Phase 8 — emit webhook events for channel lifecycle transitions ───
  // Map the internal ChannelEventType → the external Phase 8 event type.
  // Fire-and-forget so the webhook emission never blocks the caller.
  const webhookEventMap: Record<string, string> = {
    connected: "channel.connected",
    disconnected: "channel.disconnected",
    qr_expired: "channel.needs_reauth",
    error: "channel.needs_reauth", // channel errors also count as "needs reauth"
  }
  const webhookEventType = webhookEventMap[eventType]
  if (webhookEventType) {
    ;(async () => {
      try {
        const { emitEvent } = await import("./event-emitter")
        await emitEvent(tenantId, webhookEventType, {
          channel_id: channelId,
          channel_type: channelType,
          channel_event_type: eventType,
          detail: eventData || {},
        })
      } catch (e: any) {
        console.error("[channel-service] emitEvent failed:", e?.message || e)
      }
    })()
  }
}

// ─── Internal: read + validate a channel row belongs to the tenant ──────────
async function getTenantChannel(
  tenantId: string,
  channelId: string,
  options?: { expectType?: ChannelType; expectStatus?: ChannelStatus | ChannelStatus[] },
) {
  const channel = await db.connectedChannel.findFirst({
    where: { id: channelId, tenantId },
  })
  if (!channel) return null
  if (options?.expectType && channel.type !== options.expectType) return null
  if (options?.expectStatus) {
    const allowed = Array.isArray(options.expectStatus) ? options.expectStatus : [options.expectStatus]
    if (!allowed.includes(channel.status as ChannelStatus)) return channel // return the row so caller can decide
  }
  return channel
}

// ─── Public: list channels for a tenant ────────────────────────────────────
export async function listChannels(
  tenantId: string,
  type?: ChannelType,
): Promise<ChannelListItem[]> {
  const where: { tenantId: string; type?: string } = { tenantId }
  if (type) where.type = type
  const rows = await db.connectedChannel.findMany({
    where,
    orderBy: { createdAt: "asc" },
  })
  return rows.map(rowToHealth)
}

// ─── Public: get one channel + health snapshot ──────────────────────────────
export async function getChannelHealth(
  tenantId: string,
  channelId: string,
): Promise<ChannelHealth | null> {
  const channel = await db.connectedChannel.findFirst({
    where: { id: channelId, tenantId },
  })
  if (!channel) return null
  // ─── Lazily mark expired QRs as needs_attention ──────────────────────────
  // This is the single place where the QR-expiry state transition fires so it
  // works whether the dashboard polls /health or /qr-status. Logs a ChannelEvent
  // the first time the transition happens so Phase 3 hooks see it.
  if (
    channel.type === "whatsapp_qr" &&
    channel.status === "connecting" &&
    channel.qrGeneratedAt &&
    isQRExpired(channel.qrGeneratedAt)
  ) {
    await db.connectedChannel.update({
      where: { id: channel.id },
      data: {
        status: "needs_attention",
        statusDetail: "QR expired — refresh to generate a new code",
        qrCodeData: null,
      },
    })
    await logChannelEvent(tenantId, channel.id, "whatsapp_qr", "qr_expired", {
      qrGeneratedAt: channel.qrGeneratedAt.toISOString(),
    })
    const refreshed = await db.connectedChannel.findFirst({ where: { id: channel.id, tenantId } })
    if (refreshed) return rowToHealth(refreshed)
  }
  return rowToHealth(channel)
}

// ─── Public: create a new channel row ──────────────────────────────────────
export async function createChannel(
  tenantId: string,
  input: {
    type: ChannelType
    label?: string | null
    chatbotId?: string | null
  },
): Promise<ChannelListItem> {
  // Phase 9: pre-flight connected-channels limit check. Website channels
  // are always allowed (they're "free" — the widget is just an embed snippet
  // and a tenant can have many of them under any plan). For WhatsApp + Instagram,
  // we check the limit before allowing a new connection.
  if (input.type !== "website") {
    const channelsCheck = await checkConnectedChannelsLimit(tenantId, 1)
    if (!channelsCheck.ok) {
      const err = new Error(channelsCheck.message || "Connected channel limit reached")
      ;(err as any).errorCode = "usage_limit_reached"
      ;(err as any).metric = "connected_channels"
      ;(err as any).used = channelsCheck.used
      ;(err as any).limit = channelsCheck.limit
      throw err
    }
  }
  // Website channels are always "connected" — the widget is just an embed
  // snippet, there's no approval step. Phase 1 still tracks them as a
  // ConnectedChannel so the unified inbox can list "Website widget" alongside
  // WhatsApp + Instagram + filter conversations by source.
  const initialStatus: ChannelStatus =
    input.type === "website" ? "connected" : "not_connected"
  const channel = await db.connectedChannel.create({
    data: {
      tenantId,
      type: input.type,
      label: input.label ?? null,
      chatbotId: input.chatbotId ?? null,
      status: initialStatus,
      ...(input.type === "website"
        ? { lastConnectedAt: new Date(), syncStatus: "completed", syncProgress: 0, syncTotal: 0 }
        : {}),
    },
  })
  await logChannelEvent(tenantId, channel.id, input.type, input.type === "website" ? "connected" : "qr_generated", {
    label: input.label,
    chatbotId: input.chatbotId,
  })
  return rowToHealth(channel)
}

// ─── Public: generate (or refresh) a WhatsApp QR ────────────────────────────
// Sets status to "connecting", generates a fresh QR payload, stores it in
// qrCodeData as JSON, stamps qrGeneratedAt. Returns the QR payload so the
// route handler can hand the raw string to the frontend's QR renderer.
//
// For Phase 1 the QR encodes {sessionId, tenantId, type, channelId, expiresAt}.
// The frontend renders it as an actual scannable image. The "scan" itself is
// confirmed manually by the owner entering their phone number after the
// visual QR scan — see confirmWhatsAppConnection below.
//
// To swap in Baileys later: replace `buildQRPayload` with the real
// `makeWASocket` QR event payload. Everything else (state machine, polling,
// sync trigger, ChannelEvent logging) stays identical.
export async function generateWhatsAppQR(
  tenantId: string,
  channelId: string,
): Promise<{ qrDataUrl: string; sessionId: string; expiresAt: string } | null> {
  const channel = await getTenantChannel(tenantId, channelId, { expectType: "whatsapp_qr" })
  if (!channel) return null

  const payload = buildQRPayload(tenantId, channelId)
  const now = new Date()
  await db.connectedChannel.update({
    where: { id: channelId },
    data: {
      status: "connecting",
      statusDetail: "Waiting for QR scan",
      qrCodeData: JSON.stringify(payload),
      qrGeneratedAt: now,
      // Reset any stale sync state from a prior connection attempt
      syncStatus: "idle",
      syncProgress: 0,
      syncTotal: null,
    },
  })
  await logChannelEvent(tenantId, channelId, "whatsapp_qr", "qr_generated", {
    sessionId: payload.sessionId,
    expiresAt: payload.expiresAt,
  })
  return {
    // We call this "qrDataUrl" for the route contract but it's actually the
    // raw JSON string the frontend encodes into a QR image. The frontend
    // passes qrDataUrl straight into its QR library (e.g. qrcode.toDataURL).
    qrDataUrl: payload.qrString,
    sessionId: payload.sessionId,
    expiresAt: payload.expiresAt,
  }
}

// ─── Public: refresh an expired/used QR ────────────────────────────────────
// Convenience wrapper — same as generateWhatsAppQR but exposed as a separate
// API for the "Refresh QR" button on a channel whose QR has expired.
export async function refreshQR(
  tenantId: string,
  channelId: string,
): Promise<{ qrDataUrl: string; sessionId: string; expiresAt: string } | null> {
  return generateWhatsAppQR(tenantId, channelId)
}

// ─── Public: poll QR scan status ───────────────────────────────────────────
// Frontend polls this every ~2 seconds while a QR is on screen. Returns the
// current status + (if still valid) the same QR payload so the frontend can
// re-render after a refresh. If the QR has expired, we transition the channel
// to "needs_attention" + return { expired: true } so the frontend can prompt
// the owner to refresh.
export async function checkQRScanStatus(
  tenantId: string,
  channelId: string,
): Promise<{
  status: ChannelStatus
  expired: boolean
  qrData?: QRCodePayload
  statusDetail?: string | null
}> {
  const channel = await db.connectedChannel.findFirst({ where: { id: channelId, tenantId } })
  if (!channel) return { status: "not_connected", expired: true }

  // If already past connecting (owner confirmed, or already disconnected) —
  // return as-is, no expiry logic.
  if (channel.status !== "connecting") {
    return { status: channel.status as ChannelStatus, expired: false, statusDetail: channel.statusDetail }
  }

  // Still in connecting — check QR freshness
  if (!channel.qrGeneratedAt || isQRExpired(channel.qrGeneratedAt)) {
    // Mark needs_attention once. The /health route also does this — doing it
    // here too means the polling endpoint is the source of truth.
    await db.connectedChannel.update({
      where: { id: channelId },
      data: {
        status: "needs_attention",
        statusDetail: "QR expired — refresh to generate a new code",
        qrCodeData: null,
      },
    })
    await logChannelEvent(tenantId, channelId, "whatsapp_qr", "qr_expired", {})
    return { status: "needs_attention", expired: true, statusDetail: "QR expired — refresh to generate a new code" }
  }

  // QR still fresh — return it so the frontend can render
  let qrData: QRCodePayload | undefined
  if (channel.qrCodeData) {
    try {
      qrData = JSON.parse(channel.qrCodeData) as QRCodePayload
    } catch {
      qrData = undefined
    }
  }
  return { status: "connecting", expired: false, qrData, statusDetail: channel.statusDetail }
}

// ─── Public: confirm WhatsApp connection after owner scans the QR ─────────
// Phase 1: the owner scans the QR (the rendered image), sees the WhatsApp
// "Linked Devices → Link a Device" confirmation on their phone, then enters
// the phone number they just linked + clicks "I've scanned it" in our
// dashboard. This transitions status to "connected" + kicks off sync.
//
// Phase 2 (Baileys): this function fires when the WebSocket connection is
// established — no manual phone-number entry needed. The phoneNumber arg
// becomes the phone number pulled from the Baileys connection state.
export async function confirmWhatsAppConnection(
  tenantId: string,
  channelId: string,
  phoneNumber: string,
): Promise<ChannelListItem | null> {
  const channel = await getTenantChannel(tenantId, channelId, { expectType: "whatsapp_qr" })
  if (!channel) return null

  const normalized = phoneNumber.replace(/[^\d+]/g, "")
  const now = new Date()
  await db.connectedChannel.update({
    where: { id: channelId },
    data: {
      status: "connected",
      statusDetail: "Connected via WhatsApp linked device",
      phoneNumber: normalized,
      lastConnectedAt: now,
      qrCodeData: null,
      qrGeneratedAt: null,
      lastHealthCheckAt: now,
    },
  })
  await logChannelEvent(tenantId, channelId, "whatsapp_qr", "qr_scanned", { phoneNumber: normalized })
  await logChannelEvent(tenantId, channelId, "whatsapp_qr", "connected", { phoneNumber: normalized })
  // Fire-and-forget — startSync kicks off a background ScheduledJob
  await startSync(tenantId, channelId)
  const refreshed = await db.connectedChannel.findFirst({ where: { id: channelId, tenantId } })
  return refreshed ? rowToHealth(refreshed) : null
}

// ─── Public: start sync of existing conversations ──────────────────────────
// For Phase 1 this is a simulation — we count existing conversations on the
// channel + walk syncProgress from 0 → syncTotal across a few ScheduledJob
// ticks. A real implementation would pull existing chats via the WhatsApp
// Multi-Device API (Baileys) or the Instagram Graph API.
//
// We use a ScheduledJob (jobType="channel_sync") so the existing scheduler
// picks it up. The scheduler runs in-process so a single bun script can drive
// the ticks by calling runJob directly. The job's config carries the
// channelId + the count of conversations to "sync"; each tick increments
// syncProgress by a step and logs a sync_progress event. When syncProgress
// reaches syncTotal the job marks itself completed + isActive=false.
export async function startSync(
  tenantId: string,
  channelId: string,
): Promise<{ syncStarted: true; syncTotal: number; jobId: string }> {
  const channel = await db.connectedChannel.findFirst({ where: { id: channelId, tenantId } })
  if (!channel) throw new Error("Channel not found")

  // Count existing conversations tagged to this channel — the simulation
  // pretends to "ingest" them. For a brand-new channel this is 0 (no prior
  // conversations to import) which is the correct Phase-1 happy path.
  const existingCount = await db.conversation.count({
    where: { tenantId, connectedChannelId: channelId },
  })

  // For a brand-new QR-linked number, simulate finding ~3 chats to sync so
  // the UI has a meaningful "syncing — X of 3" indicator to show. Real
  // implementations would report the actual count from the device.
  const syncTotal = Math.max(existingCount, 3)
  const now = new Date()
  await db.connectedChannel.update({
    where: { id: channelId },
    data: {
      syncStatus: "syncing",
      syncProgress: 0,
      syncTotal,
      syncStartedAt: now,
      syncCompletedAt: null,
    },
  })
  await logChannelEvent(tenantId, channelId, channel.type as ChannelType, "sync_started", {
    syncTotal,
  })

  // Schedule a one-off job — the scheduler's runJob dispatches by jobType.
  // For Phase 1 we use "channel_sync" with a near-immediate nextRunAt so the
  // existing scheduler picks it up on the next tick. Tests can call runJob
  // directly to step the sync forward without waiting for the cron.
  const job = await db.scheduledJob.create({
    data: {
      tenantId,
      jobType: "channel_sync",
      cronPattern: "*/1 * * * *", // informational — the job self-deactivates on completion
      config: JSON.stringify({ channelId, syncTotal, step: 1 }),
      nextRunAt: new Date(now.getTime() + 1000),
      isActive: true,
    },
  })

  return { syncStarted: true, syncTotal, jobId: job.id }
}

// ─── Public: force a re-sync ───────────────────────────────────────────────
export async function forceResync(
  tenantId: string,
  channelId: string,
): Promise<{ syncStarted: true; syncTotal: number; jobId: string }> {
  const channel = await db.connectedChannel.findFirst({ where: { id: channelId, tenantId } })
  if (!channel) throw new Error("Channel not found")
  await logChannelEvent(tenantId, channelId, channel.type as ChannelType, "sync_started", {
    triggeredBy: "force_resync",
  })
  return startSync(tenantId, channelId)
}

// ─── Public: disconnect a channel ──────────────────────────────────────────
// Sets status to "not_connected" + clears tokens + QR data. Does NOT delete
// the channel row so the conversation history is preserved + the owner can
// reconnect later. The conversation rows themselves stay tagged to the
// (now disconnected) channel via connectedChannelId — the unified inbox shows
// them under "Disconnected" state.
export async function disconnectChannel(
  tenantId: string,
  channelId: string,
): Promise<ChannelListItem | null> {
  const channel = await db.connectedChannel.findFirst({ where: { id: channelId, tenantId } })
  if (!channel) return null
  const now = new Date()
  await db.connectedChannel.update({
    where: { id: channelId },
    data: {
      status: "not_connected",
      statusDetail: "Disconnected by owner",
      qrCodeData: null,
      qrGeneratedAt: null,
      accessToken: null,
      refreshToken: null,
      tokenExpiresAt: null,
      lastDisconnectedAt: now,
      syncStatus: channel.type === "website" ? "completed" : "idle",
    },
  })
  await logChannelEvent(tenantId, channelId, channel.type as ChannelType, "disconnected", {})
  const refreshed = await db.connectedChannel.findFirst({ where: { id: channelId, tenantId } })
  return refreshed ? rowToHealth(refreshed) : null
}

// ─── Public: restart a connected channel that's having issues ────────────
// Transitions to "connecting" briefly, then back to "connected" if the
// health check passes. For Phase 1 we just transition back to "connected"
// after a short delay since there's no real socket to re-establish. Phase 2
// (Baileys) would re-establish the WebSocket here.
export async function restartChannel(
  tenantId: string,
  channelId: string,
): Promise<ChannelListItem | null> {
  const channel = await db.connectedChannel.findFirst({ where: { id: channelId, tenantId } })
  if (!channel) return null
  await db.connectedChannel.update({
    where: { id: channelId },
    data: {
      status: "connecting",
      statusDetail: "Reconnecting…",
    },
  })
  await logChannelEvent(tenantId, channelId, channel.type as ChannelType, "reconnecting", {})

  // For Phase 1 we just transition back to "connected" after a tiny delay so
  // the UI can show the "Reconnecting…" state. A real Baileys implementation
  // would wait for the WebSocket to actually re-establish.
  await new Promise((r) => setTimeout(r, 50))

  if (channel.type === "website") {
    await db.connectedChannel.update({
      where: { id: channelId },
      data: { status: "connected", statusDetail: "Website widget — always connected" },
    })
  } else if (channel.type === "instagram") {
    await db.connectedChannel.update({
      where: { id: channelId },
      data: { status: "connected", statusDetail: "Instagram OAuth reconnected", lastConnectedAt: new Date() },
    })
    await logChannelEvent(tenantId, channelId, "instagram", "connected", { via: "restart" })
  } else if (channel.type === "whatsapp_qr" && channel.phoneNumber) {
    await db.connectedChannel.update({
      where: { id: channelId },
      data: { status: "connected", statusDetail: "WhatsApp reconnected", lastConnectedAt: new Date() },
    })
    await logChannelEvent(tenantId, channelId, "whatsapp_qr", "connected", { via: "restart" })
  } else {
    // No phone number on record — fall back to needs_attention so the owner
    // re-scans a fresh QR.
    await db.connectedChannel.update({
      where: { id: channelId },
      data: { status: "needs_attention", statusDetail: "Restart failed — re-scan QR" },
    })
    await logChannelEvent(tenantId, channelId, channel.type as ChannelType, "error", {
      reason: "restart_without_phone",
    })
  }
  const refreshed = await db.connectedChannel.findFirst({ where: { id: channelId, tenantId } })
  return refreshed ? rowToHealth(refreshed) : null
}

// ─── Public: get-or-create a website channel for a chatbot ────────────────
// Website widgets are always "connected" (no platform approval step). This
// helper is called by the widget config route + the dashboard's "Embed
// snippet" tab so every chatbot has a website ConnectedChannel row from the
// moment it's created.
export async function getOrCreateWebsiteChannel(
  tenantId: string,
  chatbotId: string,
): Promise<ChannelListItem> {
  const existing = await db.connectedChannel.findFirst({
    where: { tenantId, type: "website", chatbotId },
  })
  if (existing) return rowToHealth(existing)
  const created = await db.connectedChannel.create({
    data: {
      tenantId,
      type: "website",
      chatbotId,
      status: "connected",
      statusDetail: "Website widget — always connected",
      lastConnectedAt: new Date(),
      syncStatus: "completed",
      syncProgress: 0,
      syncTotal: 0,
    },
  })
  await logChannelEvent(tenantId, created.id, "website", "connected", { chatbotId })
  return rowToHealth(created)
}

// ─── Internal: row → health/list shape ────────────────────────────────────
function rowToHealth(row: {
  id: string
  type: string
  status: string
  statusDetail: string | null
  lastConnectedAt: Date | null
  lastDisconnectedAt: Date | null
  lastHealthCheckAt: Date | null
  syncStatus: string | null
  syncProgress: number | null
  syncTotal: number | null
  label?: string | null
  phoneNumber?: string | null
  accountId?: string | null
  accountUsername?: string | null
  chatbotId?: string | null
  createdAt?: Date
  updatedAt?: Date
}): ChannelListItem {
  return {
    id: row.id,
    type: row.type as ChannelType,
    status: row.status as ChannelStatus,
    statusDetail: row.statusDetail,
    lastConnectedAt: asISO(row.lastConnectedAt),
    lastDisconnectedAt: asISO(row.lastDisconnectedAt),
    lastHealthCheckAt: asISO(row.lastHealthCheckAt),
    syncStatus: row.syncStatus,
    syncProgress: row.syncProgress,
    syncTotal: row.syncTotal,
    label: row.label ?? null,
    phoneNumber: row.phoneNumber ?? null,
    accountId: row.accountId ?? null,
    accountUsername: row.accountUsername ?? null,
    chatbotId: row.chatbotId ?? null,
    createdAt: row.createdAt ? row.createdAt.toISOString() : new Date().toISOString(),
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : new Date().toISOString(),
  }
}

// ─── Sync job tick — called by the scheduler's runJob dispatch ────────────
// Exported so the scheduler can wire it up + so tests can step the sync
// forward without waiting on the cron. Each tick increments syncProgress by
// `step` (default 1), logs a sync_progress event, and when syncProgress >=
// syncTotal marks the channel as syncStatus="completed" + deactivates the job.
export async function tickChannelSync(job: {
  id: string
  tenantId: string
  config: string | null
}): Promise<{ syncProgress: number; syncTotal: number; completed: boolean }> {
  const cfg = job.config ? JSON.parse(job.config) : {}
  const channelId: string | undefined = cfg.channelId
  const syncTotal: number = Number(cfg.syncTotal ?? 0)
  const step: number = Number(cfg.step ?? 1)
  if (!channelId) {
    return { syncProgress: 0, syncTotal: 0, completed: true }
  }
  const channel = await db.connectedChannel.findFirst({
    where: { id: channelId, tenantId: job.tenantId },
  })
  if (!channel) {
    return { syncProgress: 0, syncTotal, completed: true }
  }
  const current = channel.syncProgress ?? 0
  const next = Math.min(current + step, syncTotal)
  const completed = next >= syncTotal
  await db.connectedChannel.update({
    where: { id: channelId },
    data: {
      syncProgress: next,
      syncStatus: completed ? "completed" : "syncing",
      syncCompletedAt: completed ? new Date() : null,
    },
  })
  await logChannelEvent(job.tenantId, channelId, channel.type as ChannelType, "sync_progress", {
    syncProgress: next,
    syncTotal,
  })
  if (completed) {
    await logChannelEvent(job.tenantId, channelId, channel.type as ChannelType, "sync_completed", {
      syncTotal,
    })
    // Deactivate the job so the scheduler doesn't keep ticking it
    await db.scheduledJob.update({
      where: { id: job.id },
      data: { isActive: false },
    }).catch(() => {})
    logEvent({
      tenantId: job.tenantId,
      eventType: "sync_completed",
      properties: { channelId, syncTotal },
    }).catch(() => {})
  }
  return { syncProgress: next, syncTotal, completed }
}

// ─── Public: receive a message on a connected channel ──────────────────
// Generic helper used by the Instagram webhook + future WhatsApp-QR inbound
// route. Persists a Conversation (channel=channel.type) tagged with
// connectedChannelId, saves the user message, runs ragQuery, saves the
// assistant reply. Returns the conversation id + the assistant response so
// the caller (Instagram DM webhook, future WhatsApp-QR inbound route) can
// push the reply back through the platform's own send API.
//
// NOTE: This is the unified inbound path for non-widget channels. The widget
// already has its own pipeline in /api/v1/query — we don't change that. The
// WhatsApp official API inbound still flows through whatsapp-service.ts
// receiveMessage. This helper is for the Phase-1 NEW lanes (Instagram DMs +
// future WhatsApp-QR inbound).
export async function receiveChannelMessage(params: {
  tenantId: string
  channelId: string
  customerIdentifier: string // phone number for whatsapp, IG-scoped user ID for instagram
  customerName?: string | null
  messageText: string
  sessionId?: string
}): Promise<{
  conversationId: string
  userMessageId: string
  response: string
  escalated: boolean
  fallback: boolean
}> {
  const { tenantId, channelId, customerIdentifier, messageText } = params
  const channel = await db.connectedChannel.findFirst({ where: { id: channelId, tenantId } })
  if (!channel) throw new Error("Channel not found")
  const chatbot = await db.chatbot.findFirst({ where: { tenantId, isActive: true } })
  if (!chatbot) throw new Error("No active chatbot for tenant")

  // SHA-256 the customer identifier so the conversation hash is stable
  const { sha256 } = await import("./auth")
  const customerHash = sha256(customerIdentifier)
  const sessionId = params.sessionId || `${channel.type}:${customerIdentifier}:${Date.now()}`

  let conversation = await db.conversation.findFirst({
    where: {
      tenantId,
      connectedChannelId: channelId,
      customerIdentifierHash: customerHash,
    },
    orderBy: { lastMessageAt: "desc" },
  })
  if (!conversation) {
    conversation = await db.conversation.create({
      data: {
        tenantId,
        chatbotId: chatbot.id,
        channel: channel.type,
        customerIdentifierHash: customerHash,
        sessionId,
        connectedChannelId: channelId,
      },
    })
    // ─── Phase 8 — emit conversation.created event ─────────────────────────
    ;(async () => {
      try {
        const { emitEvent } = await import("./event-emitter")
        await emitEvent(tenantId, "conversation.created", {
          conversation: {
            id: conversation.id,
            channel: conversation.channel,
            sessionId: conversation.sessionId,
            connectedChannelId: conversation.connectedChannelId,
          },
        })
      } catch (e: any) {
        console.error("[channel-service] emitEvent conversation.created failed:", e?.message || e)
      }
    })()
  }

  // Persist user message
  const userMessage = await db.message.create({
    data: { conversationId: conversation.id, role: "user", content: messageText },
    select: { id: true, role: true, content: true, createdAt: true, conversationId: true },
  })

  // ─── Phase 8 — emit message.created event ─────────────────────────────────
  ;(async () => {
    try {
      const { emitEvent } = await import("./event-emitter")
      await emitEvent(tenantId, "message.created", {
        message: {
          id: userMessage.id,
          conversationId: userMessage.conversationId,
          role: userMessage.role,
          content: userMessage.content,
          createdAt: userMessage.createdAt.toISOString(),
        },
        conversation: {
          id: conversation.id,
          channel: conversation.channel,
        },
        channel: {
          id: channelId,
          type: channel.type,
        },
      })
    } catch (e: any) {
      console.error("[channel-service] emitEvent message.created failed:", e?.message || e)
    }
  })()

  await logChannelEvent(tenantId, channelId, channel.type as ChannelType, "message_received", {
    conversationId: conversation.id,
    customerIdentifier,
  })

  // ─── Phase 5 — AI agent lifecycle (Instagram / WhatsApp-QR inbound) ─────
  // The AI agent decides whether to respond to this customer message + applies
  // the response delay + cooldown. If the AI should not respond, we skip
  // ragQuery entirely — no channel reply is sent. The webhook still returns 200.
  let aiAgentLifecycle: { finishComposing: () => Promise<void> } | null = null
  try {
    const { runLifecycleForCustomerMessage } = await import("./ai-agent-service")
    const lifecycle = await runLifecycleForCustomerMessage({
      tenantId,
      conversationId: conversation.id,
      message: messageText,
    })
    if (lifecycle.action === "skip" || lifecycle.action === "paused") {
      return {
        conversationId: conversation.id,
        userMessageId: userMessage.id,
        response: "",
        escalated: false,
        fallback: false,
      }
    }
    aiAgentLifecycle = { finishComposing: lifecycle.finishComposing }
  } catch (e: any) {
    console.error("[channel-service] AI agent lifecycle failed:", e?.message || e)
  }

  // Run RAG pipeline
  const { ragQuery } = await import("./ai")
  const { getPlanConfig } = await import("./api-helpers")
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, businessType: true, planTier: true, queryCountMonth: true, status: true },
  })
  if (!tenant) throw new Error("Tenant not found")
  const plan = getPlanConfig(tenant.planTier)
  const historyMessages = await db.message.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: "desc" },
    take: 6,
    select: { role: true, content: true },
  })
  historyMessages.reverse()
  const result = await ragQuery({
    chatbot,
    tenantId,
    message: messageText,
    plan,
    history: historyMessages.map((m) => ({ role: m.role, content: m.content })),
    customerIdentifier: customerHash,
    businessName: tenant.name,
    businessType: tenant.businessType,
    channel: channel.type as "widget" | "whatsapp" | "demo" | "instagram" | "whatsapp_qr",
    conversationId: conversation.id,
    sessionId: conversation.sessionId,
    // Phase 0 root cause #8: Instagram + WhatsApp-QR are customer-facing
    // channels — owner-command heuristic must NOT fire here.
    isAuthenticated: false,
  })

  // Persist assistant reply (Phase 5: persist persistedResponse when
  // groundedness failed on a streamed response).
  try {
    await db.message.create({
      data: {
        conversationId: conversation.id,
        role: "assistant",
        content: result.persistedResponse || result.response,
        modelUsed: result.modelUsed,
        responseMs: result.responseMs,
        cacheHit: result.cached,
        confidence: result.confidence,
        knowledgeSource: result.knowledgeSource || (result.cached ? "cache" : result.fallback ? "fallback" : "business-docs"),
      },
    })
  } finally {
    if (aiAgentLifecycle) await aiAgentLifecycle.finishComposing()
  }
  await db.conversation.update({
    where: { id: conversation.id },
    data: {
      lastMessageAt: new Date(),
      messageCount: { increment: 2 },
      escalated: result.escalated ? true : conversation.escalated,
    },
  })
  db.tenant.update({
    where: { id: tenantId },
    data: { queryCountMonth: { increment: 1 } },
  }).catch(() => {})
  await logChannelEvent(tenantId, channelId, channel.type as ChannelType, "message_sent", {
    conversationId: conversation.id,
    escalated: result.escalated,
    fallback: result.fallback,
  })

  // Phase 3 — Fire automation rules fire-and-forget. Don't block the webhook
  // response on automation. The automation engine evaluates the inbound
  // message against all enabled rules for this tenant.
  ;(async () => {
    try {
      const { evaluateRules } = await import("./automation-engine")
      await evaluateRules(tenantId, {
        type: "message_received",
        conversationId: conversation.id,
        messageId: userMessage.id,
        message: messageText,
        channel: channel.type as string,
        connectedChannelId: channelId,
        customerIdentifierHash: customerHash,
      })
    } catch (e) {
      console.error("[channel-service] automation engine failed:", e)
    }
  })()

  // ─── Phase 7 — Opt-out detection (requirement 11) ─────────────────────────
  // If the customer's inbound message matched an opt-out phrase, persist
  // an OptOutRecord so future broadcasts auto-exclude them.
  ;(async () => {
    try {
      const { detectOptOutPhrase, addOptOut } = await import("./safe-send-service")
      const phrase = detectOptOutPhrase(messageText || "", true)
      if (phrase) {
        // For instagram, customerIdentifier is the IG-scoped user ID, not
        // a phone. addOptOut stores whatever identifier we pass — broadcasts
        // will skip the contact by phone OR IG-id match.
        await addOptOut(
          tenantId,
          channel.type === "whatsapp_qr" ? customerIdentifier : null,
          channel.type === "whatsapp_qr" ? "whatsapp" : channel.type,
          phrase,
          conversation.contactId || undefined,
        )
      }
    } catch (e) {
      console.error("[channel-service] opt-out persist failed:", e)
    }
  })()

  return {
    conversationId: conversation.id,
    userMessageId: userMessage.id,
    response: result.response,
    escalated: result.escalated,
    fallback: result.fallback,
  }
}
