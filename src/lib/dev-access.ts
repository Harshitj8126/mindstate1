import { NextRequest, NextResponse } from "next/server"
import { getApiAuthContext, errorResponse, json } from "./api-helpers"
import { verifyApiKey, hasScope, checkApiRateLimit } from "./api-key-service"
import type { AuthContext } from "./api-helpers"

// ─── Shared auth + rate-limit guard for every /dev route ─────────────────────
//
// Returns the AuthContext if the caller is authenticated (cookie OR API key)
// AND has the required scope (only enforced for API-key callers; cookie
// callers — i.e. the dashboard user — are always allowed).
//
// Also enforces the per-API-key rate limit. On rate-limit overflow, returns
// a 429 with the { error: "rate_limit_exceeded", limit, window } body so the
// caller can back off.
//
// Usage in a route:
//   const guard = await requireDevAccess(req, "tickets:read")
//   if (guard.error) return guard.error
//   const ctx = guard.ctx!
//
// We return a discriminated union so the caller doesn't have to deal with
// null-checking the ctx.

export interface DevAccessResult {
  ctx: AuthContext | null
  error: NextResponse | null
  apiKeyId: string | null
  rateLimitPerMin: number | null
}

export async function requireDevAccess(
  req: NextRequest,
  requiredScope: Parameters<typeof hasScope>[1],
): Promise<DevAccessResult> {
  const ctx = await getApiAuthContext(req)
  if (!ctx) {
    return {
      ctx: null,
      error: errorResponse(
        "Not authenticated — provide a valid X-API-Key header or a logged-in session cookie.",
        401,
      ),
      apiKeyId: null,
      rateLimitPerMin: null,
    }
  }

  // If this is an API-key auth, enforce the scope + the per-key rate limit.
  // We detect API-key auth by checking the X-API-Key header presence.
  const apiKeyHeader = req.headers.get("x-api-key")
  if (apiKeyHeader) {
    const keyInfo = await verifyApiKey(req)
    if (!keyInfo) {
      return {
        ctx: null,
        error: errorResponse("Invalid API key", 401),
        apiKeyId: null,
        rateLimitPerMin: null,
      }
    }
    if (!hasScope(keyInfo.scopes, requiredScope)) {
      return {
        ctx: null,
        error: errorResponse(`API key missing required scope: ${requiredScope}`, 403),
        apiKeyId: keyInfo.apiKeyId,
        rateLimitPerMin: keyInfo.rateLimitPerMin,
      }
    }
    if (!checkApiRateLimit(keyInfo.apiKeyId, keyInfo.rateLimitPerMin)) {
      return {
        ctx: null,
        error: json(
          {
            error: "rate_limit_exceeded",
            limit: keyInfo.rateLimitPerMin,
            window: "1 minute",
          },
          429,
        ),
        apiKeyId: keyInfo.apiKeyId,
        rateLimitPerMin: keyInfo.rateLimitPerMin,
      }
    }
    return { ctx, error: null, apiKeyId: keyInfo.apiKeyId, rateLimitPerMin: keyInfo.rateLimitPerMin }
  }

  // Cookie-based auth — no per-key rate limit (the dashboard user is
  // already rate-limited by the global rate limiter where applicable).
  return { ctx, error: null, apiKeyId: null, rateLimitPerMin: null }
}
