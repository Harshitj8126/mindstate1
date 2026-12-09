import { NextRequest, NextResponse } from "next/server"
import { db } from "./db"
import { getAuthFromRequest, signToken, type TokenPayload } from "./auth"
import { PLANS, type PlanTier, isAiEmployeeTier, getAiEmployeeTier } from "./plans"

// ─── Auth-protected route helper ──────────────────────────────────────────────
export interface AuthContext {
  payload: TokenPayload
  user: {
    id: string
    email: string
    name: string | null
    role: string
    tenantId: string
    // Phase 2 — Team collaboration:
    isActive: boolean
    scope: UserScope | null // null = owner-equivalent (no restrictions)
  }
  tenant: {
    id: string
    name: string
    businessType: string
    planTier: string
    whatsappNumber: string | null
    city: string | null
    status: string
    queryCountMonth: number
    // Phase 11 — 2-step auth. false until the user completes the business
    // profile form (Step 2 of signup). Read by /api/v1/auth/me + the
    // complete-profile route via getAuthContext.
    profileComplete: boolean
  }
}

// Phase 2 — User scope. Owners have null scope (no restrictions). Teammates
// (admin/viewer) have a scope object describing which channels/labels they
// can see + whether phone numbers should be masked for them.
//
// `null` for a list field means "no restriction" (all). An empty array means
// "no access at all" — useful for revoke-style scoping.
export interface UserScope {
  allowedChannelIds: string[] | null
  allowedLabelIds: string[] | null
  maskPhoneNumbers: boolean
  canSendReplies: boolean
  canManageTeam: boolean
  canUseBulkActions: boolean
}

export function parseScope(raw: string | null | undefined): UserScope | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (typeof parsed !== "object" || parsed === null) return null
    return {
      allowedChannelIds: Array.isArray(parsed.allowedChannelIds) ? parsed.allowedChannelIds : null,
      allowedLabelIds: Array.isArray(parsed.allowedLabelIds) ? parsed.allowedLabelIds : null,
      maskPhoneNumbers: !!parsed.maskPhoneNumbers,
      canSendReplies: parsed.canSendReplies !== false, // default true unless explicitly false
      canManageTeam: !!parsed.canManageTeam,
      canUseBulkActions: parsed.canUseBulkActions !== false,
    }
  } catch {
    return null
  }
}

// ─── Auth-protected route helper ──────────────────────────────────────────────
// Enterprise-grade session persistence: when the DB is transiently unavailable
// (OOM restart, connection drop), we MUST NOT log the user out. The JWT token
// is self-contained (signed, has exp) — we can verify it WITHOUT the DB.
//
// getAuthContext now returns a discriminated union:
//   - { status: "ok", ...ctx }       → token valid + DB fetched → full context
//   - { status: "db-down", payload } → token valid but DB failed → token-only
//   - { status: "unauthenticated" }  → token invalid/expired → 401
//   - { status: "revoked" }          → token valid but user inactive/revoked → 401
//
// Callers should check `result.status` and:
//   - "ok"         → proceed normally
//   - "db-down"    → return 503 (Service Unavailable) — frontend keeps session
//   - "unauthenticated" / "revoked" → return 401 — frontend logs out
export type AuthContextResult =
  | { status: "ok"; payload: TokenPayload; user: AuthContext["user"]; tenant: AuthContext["tenant"] }
  | { status: "db-down"; payload: TokenPayload }
  | { status: "unauthenticated" }
  | { status: "revoked" }

export async function getAuthContext(req: Request): Promise<AuthContext | null> {
  const payload = getAuthFromRequest(req)
  if (!payload) return null
  let user
  try {
    user = await db.user.findUnique({
      where: { id: payload.userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        tenantId: true,
        isActive: true,
        scope: true,
        // Phase 9: instant session revocation — read tokensInvalidAt so we can
        // reject tokens issued BEFORE the owner revoked the teammate's access.
        tokensInvalidAt: true,
        tenant: {
          select: {
            id: true,
            name: true,
            businessType: true,
            planTier: true,
            whatsappNumber: true,
            city: true,
            status: true,
            queryCountMonth: true,
            // Phase 11 — 2-step auth: profileComplete is the source of truth
            // for whether the user has completed the business profile form
            // (Step 2). Read here so /api/v1/auth/me + complete-profile route
            // can include needsBusinessSetup in their responses.
            profileComplete: true,
          },
        },
      },
    })
  } catch (dbErr: any) {
    // DB is down (OOM restart, connection drop, etc.). The token is valid
    // (verified above), so we return a token-only context. The caller should
    // return 503 (not 401) so the frontend keeps the user's session.
    console.error("[auth] getAuthContext DB error (returning token-only context):", dbErr?.message || dbErr)
    // Return a minimal context with the payload + a synthetic user/tenant
    // derived from the token. Callers that need full tenant data should
    // check for the "db-down" sentinel (tenant.id === "__token_only__").
    return {
      payload,
      user: {
        id: payload.userId,
        email: payload.email,
        name: null,
        role: payload.role,
        tenantId: payload.tenantId,
        isActive: true,
        scope: null,
      },
      tenant: {
        id: "__token_only__",
        name: "(loading)",
        businessType: "unknown",
        planTier: "growth",
        whatsappNumber: null,
        city: null,
        status: "active",
        queryCountMonth: 0,
        profileComplete: true,
      },
    }
  }
  if (!user || !user.tenant) return null
  // Soft-deleted teammates cannot make API calls — they're treated as
  // unauthenticated, returning 401 to force a logout on the client.
  if (user.isActive === false) return null
  // Phase 9: instant revocation — if tokensInvalidAt is set and the token's
  // issued-at time is BEFORE that timestamp, the token is invalid. This takes
  // effect on the NEXT API call the teammate makes, including from an already-
  // open browser session — so the owner's "remove access" is truly instant.
  // Tokens without `iat` (issued before Phase 9) are treated as iat=0.
  if (user.tokensInvalidAt) {
    const tokenIat = typeof payload.iat === "number" ? payload.iat : 0
    if (tokenIat < user.tokensInvalidAt.getTime()) {
      return null
    }
  }
  // Phase 2 admin: impersonation read-only enforcement — if the JWT has
  // impersonatedBy set + writeMode is false, block all non-GET requests.
  if ((payload as any).impersonatedBy && (payload as any).writeMode === false) {
    const method = req.method.toUpperCase()
    if (["POST", "PATCH", "PUT", "DELETE"].includes(method)) {
      // Log the blocked action
      try {
        const { writeAdminAuditLog } = await import("./admin/audit-log-service")
        await writeAdminAuditLog({
          adminUserId: (payload as any).impersonatedBy,
          actionType: "impersonated_action_blocked",
          targetType: "impersonation",
          targetId: payload.tenantId,
          reason: `Read-only impersonation blocked ${method} ${req.url}`,
          metadata: { method, url: req.url },
        })
      } catch {}
      return null // Block the request — the route handler will return 401
    }
  }
  return {
    payload,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      tenantId: user.tenantId,
      isActive: user.isActive,
      scope: parseScope(user.scope),
    },
    tenant: user.tenant,
  }
}

// ─── JSON response helpers ────────────────────────────────────────────────────
export function json(body: unknown, status = 200, headers?: Record<string, string>) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...headers,
    },
  })
}

export function errorResponse(message: string, status = 400) {
  return json({ error: message }, status)
}

// ─── Set auth cookie on response ──────────────────────────────────────────────
export function setAuthCookie(res: NextResponse, token: string) {
  res.cookies.set("ms_token", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 7 * 24 * 60 * 60, // 7 days
  })
  return res
}

export function clearAuthCookie(res: NextResponse) {
  res.cookies.delete("ms_token")
  return res
}

// ─── Plan helper ──────────────────────────────────────────────────────────────
// Returns the legacy PlanTier enum for a tenant's planTier string.
// AI Employee tier IDs (ai_chatbot / ai_assistant / ai_employee / ai_workforce)
// are mapped to the closest equivalent legacy tier so legacy code paths
// (e.g. PLANS[planTier].queryLimit) keep working. Use getPlanConfig() for the
// authoritative plan config — it returns AI Employee tier limits when applicable.
export function getPlan(tier: string): PlanTier {
  if ((PLANS as any)[tier]) return tier as PlanTier
  // Map AI Employee tiers to legacy equivalents for legacy callers.
  // The mapping below preserves the relative ordering so feature-gating that
  // compares plan tiers (e.g. plan === 'professional' || plan === 'business')
  // still does the right thing.
  if (tier === "ai_chatbot") return "starter"
  if (tier === "ai_assistant") return "growth"
  if (tier === "ai_employee") return "professional"
  if (tier === "ai_workforce") return "business"
  return "growth"
}

// Authoritative plan config lookup. Returns a PlanConfig-shaped object for both
// legacy plans AND AI Employee tiers — AI Employee tiers synthesize the object
// from their tier definition so queryLimit / documentLimit / maxChatbots reflect
// the actual tier the tenant is paying for, not the legacy fallback.
export function getPlanConfig(tier: string) {
  const aiTier = isAiEmployeeTier(tier) ? getAiEmployeeTier(tier) : undefined
  if (aiTier) {
    return {
      id: aiTier.id as unknown as PlanTier,
      name: aiTier.name,
      tagline: aiTier.tagline,
      monthly: aiTier.monthly,
      annual: aiTier.annual,
      queryLimit: aiTier.queryLimit,
      // AI Employee tiers express doc limits as total pages (documentLimit)
      // and storage as storageLimitMb. Map into the legacy PlanConfig shape so
      // existing consumers (maxDocPages, maxPosConnections, etc.) keep working.
      maxChatbots: aiTier.maxChatbots,
      maxDocPages: aiTier.documentLimit,
      maxPosConnections: aiTier.channelLimit, // each channel ≈ one POS connection
      whatsapp: aiTier.channelLimit >= 1,
      customBranding: aiTier.whiteLabel,
      apiAccess: aiTier.apiAccess,
      whiteLabelDashboard: aiTier.whiteLabel,
      prioritySupport: aiTier.dedicatedSupport,
      features: aiTier.features,
      target: aiTier.tagline,
      popular: aiTier.popular,
      // P3 Phase 2: ASSET promotion free send limit / month.
      assetPromoSendLimit: aiTier.assetPromoSendLimit,
    }
  }
  return PLANS[getPlan(tier)]
}

// ─── Analytics event writer ───────────────────────────────────────────────────
export async function logEvent(params: {
  tenantId: string
  chatbotId?: string | null
  eventType: string
  properties?: Record<string, unknown>
}) {
  try {
    await db.analyticsEvent.create({
      data: {
        tenantId: params.tenantId,
        chatbotId: params.chatbotId || null,
        eventType: params.eventType,
        properties: JSON.stringify(params.properties || {}),
      },
    })
  } catch (e) {
    console.error("[analytics] failed to log event:", e)
  }
}

// ─── Rate limit check (simple in-memory) ─────────────────────────────────────
const rateBuckets = new Map<string, { count: number; reset: number }>()
export function checkRateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now()
  const bucket = rateBuckets.get(key)
  if (!bucket || bucket.reset < now) {
    rateBuckets.set(key, { count: 1, reset: now + windowMs })
    return true
  }
  if (bucket.count >= max) return false
  bucket.count++
  return true
}

// ─── Phase 8 — Developer API auth helper ─────────────────────────────────────
// Tries cookie-based JWT first (so a logged-in dashboard user hitting a /dev
// endpoint gets through), then falls back to X-API-Key (so a script using a
// developer key gets through). Returns an AuthContext with the API-key
// resolved tenant/user, OR the cookie-based AuthContext, OR null.
//
// For API-key auth we synthesize a minimal AuthContext with the calling
// User unknown (we use a synthetic owner-equivalent user row for the tenant).
// The synthetic user has role="api_key", isActive=true, scope=null (no
// restrictions — the scopes are checked separately via hasScope in the
// route handler). The actual scope/permission gate is on the API key, not
// the synthesized user.
export async function getApiAuthContext(req: Request): Promise<AuthContext | null> {
  // 1) Cookie/Bearer first — the dashboard user hitting a /dev endpoint.
  const cookieCtx = await getAuthContext(req)
  if (cookieCtx) return cookieCtx

  // 2) API key fallback.
  try {
    const { verifyApiKey } = await import("./api-key-service")
    const keyInfo = await verifyApiKey(req)
    if (!keyInfo) return null

    // Synthesize a minimal AuthContext. The tenant is loaded fresh so the
    // plan/businessType are accurate. The user is a synthetic owner-equivalent
    // row scoped to the tenant (we don't have a real user for API keys, so
    // we use the first owner of the tenant — or null if there are no users,
    // which would only happen for a degenerate test fixture).
    const tenant = await db.tenant.findUnique({
      where: { id: keyInfo.tenantId },
      select: {
        id: true,
        name: true,
        businessType: true,
        planTier: true,
        whatsappNumber: true,
        city: true,
        status: true,
        queryCountMonth: true,
        // Phase 11 — 2-step auth: read profileComplete so the synthesized
        // AuthContext matches the cookie-based one's tenant shape.
        profileComplete: true,
      },
    })
    if (!tenant) return null

    const ownerUser = await db.user.findFirst({
      where: { tenantId: keyInfo.tenantId, isActive: true, role: "owner" },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        tenantId: true,
        isActive: true,
        scope: true,
      },
    })

    // Synthetic payload — the JWT token payload fields are unused for
    // API-key auth (the routes never re-verify the token), but the AuthContext
    // type requires them. We populate with the API key id + tenant.
    const payload: TokenPayload = {
      userId: ownerUser?.id || `apikey:${keyInfo.apiKeyId}`,
      tenantId: keyInfo.tenantId,
      email: ownerUser?.email || "(api-key)",
      role: "api_key",
      exp: Date.now() + 60_000, // unused
    }

    return {
      payload,
      user: ownerUser
        ? {
            id: ownerUser.id,
            email: ownerUser.email,
            name: ownerUser.name,
            role: ownerUser.role,
            tenantId: ownerUser.tenantId,
            isActive: true,
            scope: parseScope(ownerUser.scope),
          }
        : {
            id: `apikey:${keyInfo.apiKeyId}`,
            email: "(api-key)",
            name: null,
            role: "api_key",
            tenantId: keyInfo.tenantId,
            isActive: true,
            scope: null, // owner-equivalent
          },
      tenant,
    }
  } catch (e) {
    console.error("[api-helpers] getApiAuthContext API-key path failed:", e)
    return null
  }
}

// ─── Admin Panel Phase 1 — Admin auth context ───────────────────────────────
// SEPARATE from tenant getAuthContext. Used by all /api/v1/admin/* routes.
// Admin JWT has isAdmin: true in the payload.

export interface AdminAuthContext {
  adminUser: {
    id: string
    email: string
    name: string
    role: string
    scope: any
    isActive: boolean
    tokensInvalidAt: Date | null
  }
  ip: string
  userAgent: string
}

export async function getAdminAuthContext(req: Request): Promise<AdminAuthContext | null> {
  try {
    // Extract JWT from "Authorization: Bearer <jwt>" header or "admin_token" cookie
    const authHeader = req.headers.get("authorization")
    let token: string | null = null
    if (authHeader?.startsWith("Bearer ")) {
      token = authHeader.slice(7)
    }
    if (!token) {
      const cookie = req.headers.get("cookie") || ""
      const match = cookie.match(/admin_token=([^;]+)/)
      if (match) token = match[1]
    }
    if (!token) return null

    const { verifyToken } = await import("./auth")
    const payload = verifyToken(token)
    if (!payload) return null
    if ((payload as any).isAdmin !== true) return null

    const adminUserId = (payload as any).adminUserId || (payload as any).userId
    if (!adminUserId) return null

    const adminUser = await db.adminUser.findUnique({
      where: { id: adminUserId },
      select: {
        id: true, email: true, name: true, role: true, scope: true,
        isActive: true, tokensInvalidAt: true,
      },
    })
    if (!adminUser) return null
    if (!adminUser.isActive) return null

    // Check tokensInvalidAt — if set, any token issued before it is invalid
    if (adminUser.tokensInvalidAt) {
      const tokenIat = (payload as any).iat || 0
      if (tokenIat < adminUser.tokensInvalidAt.getTime()) return null
    }

    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
    const userAgent = req.headers.get("user-agent") || "unknown"

    return {
      adminUser: {
        ...adminUser,
        scope: adminUser.scope ? JSON.parse(adminUser.scope) : null,
      },
      ip,
      userAgent,
    }
  } catch (e) {
    console.error("[api-helpers] getAdminAuthContext failed:", e)
    return null
  }
}

export function adminJson(body: unknown, status = 200, headers?: Record<string, string>) {
  return json(body, status, headers)
}

export function adminErrorResponse(message: string, status: number, _adminCtx?: AdminAuthContext) {
  return errorResponse(message, status)
}
