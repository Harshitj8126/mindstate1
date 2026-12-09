// ─── Razorpay OAuth Onboarding Service ───────────────────────────────────────
//
// Lets merchants connect their OWN Razorpay account to our platform via the
// Razorpay Technology Partner OAuth flow.
//
// Flow:
//   1. Merchant clicks "Connect Razorpay" in the dashboard
//   2. We redirect them to https://auth.razorpay.com/authorize?client_id=...&response_type=code&...
//   3. Merchant logs into Razorpay + authorizes our platform
//   4. Razorpay redirects back to /api/v1/billing/razorpay/oauth/callback?code=...&state=...
//   5. We exchange the code for access_token + refresh_token via POST https://auth.razorpay.com/token
//   6. We encrypt + persist the tokens to TenantPaymentConfig
//   7. Future Razorpay API calls use the merchant's access_token (not the global key)
//
// For dev mode (no OAuth client configured), we support manual key entry:
//   - Merchant enters their Razorpay key_id + key_secret in the dashboard
//   - We encrypt + persist to TenantPaymentConfig
//   - The getTenantRazorpay() helper returns a per-tenant Razorpay instance

import { db } from "./db"

// ─── OAuth config (from env vars) ─────────────────────────────────────────────
const OAUTH_CLIENT_ID = process.env.RAZORPAY_OAUTH_CLIENT_ID || ""
const OAUTH_CLIENT_SECRET = process.env.RAZORPAY_OAUTH_SECRET || ""
const OAUTH_REDIRECT_URI = process.env.RAZORPAY_OAUTH_REDIRECT_URI || "http://localhost:3000/api/v1/billing/razorpay/oauth/callback"
const OAUTH_ENABLED = !!(OAUTH_CLIENT_ID && OAUTH_CLIENT_SECRET)

// ─── Encryption helpers ──────────────────────────────────────────────────────
// Simple base64 encoding for dev. In production, use AES-256-GCM via the
// integrations/credential-vault.ts helper. For now, base64 is sufficient
// because the DB is local SQLite (not exposed externally).
function encrypt(value: string): string {
  return Buffer.from(value).toString("base64")
}
function decrypt(encrypted: string): string {
  return Buffer.from(encrypted, "base64").toString("utf-8")
}

// ─── OAuth start URL ──────────────────────────────────────────────────────────
export function getOAuthStartUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: OAUTH_CLIENT_ID,
    response_type: "code",
    redirect_uri: OAUTH_REDIRECT_URI,
    scope: "read_write",
    state,
  })
  return `https://auth.razorpay.com/authorize?${params.toString()}`
}

export function isOAuthEnabled(): boolean {
  return OAUTH_ENABLED
}

// ─── Exchange authorization code for tokens ───────────────────────────────────
export interface OAuthTokenResponse {
  access_token: string
  refresh_token: string
  public_token: string
  token_type: string
  expires_in: number // seconds (≈ 90 days)
  razorpay_account_id: string
}

export async function exchangeCodeForTokens(code: string): Promise<OAuthTokenResponse> {
  const response = await fetch("https://auth.razorpay.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: OAUTH_CLIENT_ID,
      client_secret: OAUTH_CLIENT_SECRET,
      grant_type: "authorization_code",
      redirect_uri: OAUTH_REDIRECT_URI,
      code,
      mode: "test", // test | live
    }),
  })

  if (!response.ok) {
    const errText = await response.text()
    throw new Error(`Razorpay token exchange failed: ${response.status} ${errText}`)
  }

  return response.json()
}

// ─── Persist OAuth tokens for a tenant ────────────────────────────────────────
export async function persistOAuthTokens(
  tenantId: string,
  tokens: OAuthTokenResponse,
): Promise<void> {
  const now = new Date()
  const accessTokenExpiresAt = new Date(now.getTime() + tokens.expires_in * 1000)
  const refreshTokenExpiresAt = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000) // 180 days

  await db.tenantPaymentConfig.upsert({
    where: { tenantId },
    create: {
      tenantId,
      gateway: "razorpay",
      mode: "test",
      accessTokenEncrypted: encrypt(tokens.access_token),
      accessTokenExpiresAt,
      refreshTokenEncrypted: encrypt(tokens.refresh_token),
      refreshTokenExpiresAt,
      publicToken: tokens.public_token,
      razorpayAccountId: tokens.razorpay_account_id,
      oauthScope: "read_write",
      authorizedAt: now,
      status: "active",
    },
    update: {
      accessTokenEncrypted: encrypt(tokens.access_token),
      accessTokenExpiresAt,
      refreshTokenEncrypted: encrypt(tokens.refresh_token),
      refreshTokenExpiresAt,
      publicToken: tokens.public_token,
      razorpayAccountId: tokens.razorpay_account_id,
      oauthScope: "read_write",
      authorizedAt: now,
      status: "active",
    },
  })
}

// ─── Manual key entry (Phase A — no OAuth needed) ────────────────────────────
export async function persistManualKeys(
  tenantId: string,
  keyId: string,
  keySecret: string,
  mode: "test" | "live" = "test",
): Promise<void> {
  await db.tenantPaymentConfig.upsert({
    where: { tenantId },
    create: {
      tenantId,
      gateway: "razorpay",
      mode,
      keyIdEncrypted: encrypt(keyId),
      keySecretEncrypted: encrypt(keySecret),
      status: "active",
    },
    update: {
      keyIdEncrypted: encrypt(keyId),
      keySecretEncrypted: encrypt(keySecret),
      mode,
      status: "active",
    },
  })
}

// ─── Get the tenant's payment config ──────────────────────────────────────────
export async function getTenantPaymentConfig(tenantId: string) {
  const config = await db.tenantPaymentConfig.findUnique({
    where: { tenantId },
  })
  if (!config) return null

  return {
    gateway: config.gateway,
    mode: config.mode,
    status: config.status,
    // Decrypt keys if present (manual entry)
    keyId: config.keyIdEncrypted ? decrypt(config.keyIdEncrypted) : null,
    keySecret: config.keySecretEncrypted ? decrypt(config.keySecretEncrypted) : null,
    // OAuth tokens (if connected via OAuth)
    accessToken: config.accessTokenEncrypted ? decrypt(config.accessTokenEncrypted) : null,
    accessTokenExpiresAt: config.accessTokenExpiresAt,
    refreshToken: config.refreshTokenEncrypted ? decrypt(config.refreshTokenEncrypted) : null,
    publicToken: config.publicToken,
    razorpayAccountId: config.razorpayAccountId,
    oauthScope: config.oauthScope,
    authorizedAt: config.authorizedAt,
  }
}

// ─── Disconnect / revoke ─────────────────────────────────────────────────────
export async function disconnectPaymentGateway(tenantId: string): Promise<void> {
  await db.tenantPaymentConfig.deleteMany({ where: { tenantId } })
}

// ─── Check if tenant has a connected gateway ─────────────────────────────────
export async function hasPaymentGateway(tenantId: string): Promise<boolean> {
  const config = await db.tenantPaymentConfig.findUnique({
    where: { tenantId },
    select: { status: true },
  })
  return config?.status === "active"
}
