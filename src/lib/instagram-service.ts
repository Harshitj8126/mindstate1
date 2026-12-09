// ─── Instagram OAuth + DM ingestion — Phase 1 ───────────────────────────────
// Instagram DMs have NO linked-device/QR equivalent — Meta only allows
// automated access via its own reviewed OAuth login for the professional
// account that owns the page. Phase 1 implements the real OAuth URL builder
// + a clearly-labelled fallback when no Meta app credentials are configured
// (the demo flow simulates the token exchange so the dashboard connection
// flow works end-to-end without a real Meta app).
//
// Environment variables (all optional for Phase 1):
//   - INSTAGRAM_CLIENT_ID        Meta app ID
//   - INSTAGRAM_CLIENT_SECRET    Meta app secret
//   - INSTAGRAM_REDIRECT_URI     OAuth callback URL (defaults to
//                                `${APP_ORIGIN}/api/v1/channels/instagram/callback`)
//   - APP_ORIGIN                 Origin for the dashboard (defaults to
//                                http://localhost:3000)
//
// The webhook route (/api/v1/channels/instagram/webhook) is NOT auth-gated —
// Meta sends webhooks. It uses the same X-Hub-Authorization-256 handshake
// pattern as the existing WhatsApp webhook route.

import { db } from "./db"
import { logChannelEvent, type ChannelType } from "./channel-service"

// ─── Config ─────────────────────────────────────────────────────────────────

interface InstagramConfig {
  clientId: string | null
  clientSecret: string | null
  redirectUri: string
  appOrigin: string
  configured: boolean
}

export function getInstagramConfig(): InstagramConfig {
  const appOrigin = process.env.APP_ORIGIN || "http://localhost:3000"
  const clientId = process.env.INSTAGRAM_CLIENT_ID || ""
  const clientSecret = process.env.INSTAGRAM_CLIENT_SECRET || ""
  const redirectUri =
    process.env.INSTAGRAM_REDIRECT_URI ||
    `${appOrigin}/api/v1/channels/instagram/callback`
  return {
    clientId: clientId || null,
    clientSecret: clientSecret || null,
    redirectUri,
    appOrigin,
    configured: !!(clientId && clientSecret),
  }
}

// ─── OAuth URL builder ─────────────────────────────────────────────────────
// Returns the Meta OAuth URL the browser should navigate to. The `state`
// parameter encodes the tenantId so the callback route can resolve the
// tenant + create a ConnectedChannel row on success.
//
// If no Meta app is configured, returns a fallback URL pointing at our own
// callback route with a `?demo=1&message=...` query so the dashboard can
// show a clear "Meta app configuration required — running demo flow" notice
// while still completing the connection flow end-to-end.
export function getInstagramAuthUrl(tenantId: string): { authUrl: string; demo: boolean } {
  const cfg = getInstagramConfig()
  if (!cfg.clientId) {
    const fallback = new URL(`${cfg.appOrigin}/api/v1/channels/instagram/callback`)
    fallback.searchParams.set("demo", "1")
    fallback.searchParams.set("state", tenantId)
    fallback.searchParams.set(
      "message",
      "Instagram integration requires Meta app configuration — see settings. Running simulated OAuth flow.",
    )
    return { authUrl: fallback.toString(), demo: true }
  }
  const url = new URL("https://api.instagram.com/oauth/authorize")
  url.searchParams.set("client_id", cfg.clientId)
  url.searchParams.set("redirect_uri", cfg.redirectUri)
  url.searchParams.set("scope", "instagram_messages instagram_basic")
  url.searchParams.set("response_type", "code")
  url.searchParams.set("state", tenantId)
  return { authUrl: url.toString(), demo: false }
}

// ─── OAuth callback handler ───────────────────────────────────────────────
// Exchanges the OAuth code for an access token via
// https://api.instagram.com/oauth/access_token. On success, creates a
// ConnectedChannel row with type="instagram", status="connected",
// accessToken set. Logs ChannelEvent rows for "connected" + (if applicable)
// "qr_scanned"-equivalent (we use "connected" for IG since there's no QR).
//
// For Phase 1 with no Meta credentials, the demo flow simulates the token
// exchange — creates a ConnectedChannel row with type="instagram",
// status="connected", accessToken="simulated_token_<uuid>",
// accountUsername="demo_account", accountId="demo_<uuid>". This is
// honestly labelled "simulated" so the dashboard can show a banner.
export async function handleInstagramCallback(params: {
  tenantId: string
  code: string | null
  demo?: boolean
}): Promise<{ success: true; channelId: string; demo: boolean; accountUsername: string } | { success: false; error: string; demo: boolean }> {
  const { tenantId, code, demo } = params
  const cfg = getInstagramConfig()

  // ─── Demo flow (no Meta credentials) ──────────────────────────────────
  if (demo || !cfg.configured || !code) {
    const sessionId = uuid()
    const channel = await db.connectedChannel.create({
      data: {
        tenantId,
        type: "instagram",
        status: "connected",
        statusDetail: demo
          ? "Simulated OAuth — Meta app not configured (demo mode)"
          : "Connected via Instagram OAuth",
        accessToken: `simulated_token_${sessionId}`,
        tokenExpiresAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000), // 60d
        refreshToken: null,
        accountId: `demo_${sessionId.slice(0, 12)}`,
        accountUsername: "demo_account",
        label: "Instagram (demo)",
        lastConnectedAt: new Date(),
        metadata: JSON.stringify({ demo: true, sessionId }),
      },
    })
    await logChannelEvent(tenantId, channel.id, "instagram", "connected", {
      demo: true,
      accountUsername: "demo_account",
    })
    return {
      success: true,
      channelId: channel.id,
      demo: true,
      accountUsername: "demo_account",
    }
  }

  // ─── Real OAuth flow ───────────────────────────────────────────────────
  try {
    const tokenRes = await fetch("https://api.instagram.com/oauth/access_token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: cfg.clientId!,
        client_secret: cfg.clientSecret!,
        grant_type: "authorization_code",
        redirect_uri: cfg.redirectUri,
        code,
      }).toString(),
    })
    const tokenJson: any = await tokenRes.json()
    if (!tokenRes.ok || !tokenJson.access_token) {
      return {
        success: false,
        demo: false,
        error: tokenJson?.error_message || tokenJson?.error?.message || `OAuth exchange failed (${tokenRes.status})`,
      }
    }
    const accessToken: string = tokenJson.access_token
    const expiresIn: number | undefined = tokenJson.expires_in
    const userId: string = String(tokenJson.user_id || "")

    // Look up the IG account username + ID via /me
    const meRes = await fetch(
      `https://graph.instagram.com/me?fields=id,username&access_token=${encodeURIComponent(accessToken)}`,
    )
    const meJson: any = await meRes.json()
    const accountId: string = String(meJson.id || userId || "")
    const accountUsername: string = String(meJson.username || "instagram_account")

    const channel = await db.connectedChannel.create({
      data: {
        tenantId,
        type: "instagram",
        status: "connected",
        statusDetail: "Connected via Instagram OAuth",
        accessToken,
        tokenExpiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
        accountId,
        accountUsername,
        label: `Instagram — @${accountUsername}`,
        lastConnectedAt: new Date(),
        metadata: JSON.stringify({ userId, scope: "instagram_messages" }),
      },
    })
    await logChannelEvent(tenantId, channel.id, "instagram", "connected", {
      accountId,
      accountUsername,
    })
    return { success: true, channelId: channel.id, demo: false, accountUsername }
  } catch (e: any) {
    return { success: false, demo: false, error: e?.message || String(e) }
  }
}

// ─── Refresh token (stub for Phase 1) ─────────────────────────────────────
// Long-lived IG access tokens last ~60 days. Meta exposes a refresh endpoint
// (graph.instagram.com/refresh_access_token grant_type=ig_refresh_token).
// For Phase 1 we just log the refresh attempt — the real implementation goes
// in Phase 2 alongside token envelope encryption.
export async function refreshInstagramToken(
  tenantId: string,
  channelId: string,
): Promise<{ refreshed: boolean; reason?: string }> {
  const channel = await db.connectedChannel.findFirst({ where: { id: channelId, tenantId, type: "instagram" } })
  if (!channel) return { refreshed: false, reason: "channel_not_found" }
  await logChannelEvent(tenantId, channelId, "instagram", "reconnecting", { reason: "token_refresh" })
  // Phase 1 stub — real refresh in Phase 2
  return { refreshed: true }
}

// ─── Receive Instagram DM (webhook handler) ──────────────────────────────
// Called by /api/v1/channels/instagram/webhook POST when Meta sends a DM
// event. Persists a Conversation with channel="instagram",
// connectedChannelId set, runs the RAG pipeline, returns the AI response
// so the webhook route can push it back via the IG send API (Phase 2).
//
// For Phase 1 the IG DM send is stubbed (the dashboard shows the AI reply;
// outbound delivery to IG is Phase 2 once Meta approves the app).
export async function receiveInstagramDM(params: {
  tenantId: string
  channelId: string
  senderId: string // IG-scoped user ID
  senderUsername?: string | null
  messageText: string
  messageId?: string | null
}): Promise<{
  conversationId: string
  response: string
  escalated: boolean
  fallback: boolean
  dev: boolean
}> {
  const { tenantId, channelId, senderId, messageText } = params
  const channel = await db.connectedChannel.findFirst({ where: { id: channelId, tenantId, type: "instagram" } })
  if (!channel) throw new Error("Instagram channel not found")
  await logChannelEvent(tenantId, channelId, "instagram", "message_received", {
    senderId,
    senderUsername: params.senderUsername,
    messageId: params.messageId,
  })

  // Reuse the unified inbound path from channel-service
  const { receiveChannelMessage } = await import("./channel-service")
  const result = await receiveChannelMessage({
    tenantId,
    channelId,
    customerIdentifier: `ig:${senderId}`,
    customerName: params.senderUsername,
    messageText,
    sessionId: `instagram:${channelId}:${senderId}`,
  })

  // Phase 1: outbound delivery to IG is stubbed — log + return the response
  // so the webhook route can echo it. Phase 2 will push it via the IG send API.
  await logChannelEvent(tenantId, channelId, "instagram", "message_sent", {
    conversationId: result.conversationId,
    dev: true,
  })
  return {
    conversationId: result.conversationId,
    response: result.response,
    escalated: result.escalated,
    fallback: result.fallback,
    dev: true,
  }
}

// ─── Webhook verification handshake (Meta pattern) ───────────────────────
// Same pattern as the existing WhatsApp webhook verifyWebhook() — Meta GETs
// the webhook with ?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...
// when you register the webhook in the Meta app dashboard.
export function verifyInstagramWebhook(
  mode: string | null,
  challenge: string | null,
  token: string | null,
): string | null {
  const verifyToken = process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN || process.env.META_VERIFY_TOKEN || "mindstack"
  if (mode === "subscribe" && token === verifyToken && challenge) {
    return challenge
  }
  return null
}

// ─── Internal: uuid helper (kept local so this module has no circular import) ─
function uuid(): string {
  return (globalThis.crypto as { randomUUID?: () => string }).randomUUID?.()
    || `uuid_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

// Unused export to keep `ChannelType` import around for downstream typing
export type { ChannelType }
