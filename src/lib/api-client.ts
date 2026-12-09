"use client"

// Client-side API helper for calling /api/v1 endpoints with JWT (cookie-based).
//
// ─── Enterprise-Grade Session Persistence ────────────────────────────────────
//
// This api-client is designed for the Z.AI sandbox where the dev server can
// be OOM-killed during heavy Turbopack compilation. The watchdog restarts the
// server within 15-70 seconds. During that window:
//
//   1. /me returns 503 (not 401!) when the DB is down — the frontend keeps
//      the user's session and retries. Only a REAL 401 (token invalid/expired)
//      triggers clearAuth() + redirect to login.
//   2. The api-client retries 503/502/network errors with exponential backoff
//      up to MAX_RETRY_DURATION_MS (75s) — long enough for the watchdog to
//      restart the server.
//   3. 401 errors are NEVER retried — they're a definitive "not authenticated"
//      signal that means the JWT is invalid/expired/revoked.
//
// The result: the user stays logged in across server restarts. They only see
// the login page when their JWT actually expires (7-day TTL) or they log out.

import type { PlanConfig } from "./plans"

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

// ─── Retry configuration ─────────────────────────────────────────────────────
// The watchdog restarts the server in 15-70 seconds. We retry for up to 75s
// so the user's API call succeeds once the server is back.
const MAX_RETRY_DURATION_MS = 75_000 // 75 seconds total retry window
const INITIAL_BACKOFF_MS = 500
const MAX_BACKOFF_MS = 5000 // cap at 5s between retries

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// Retryable: server-degraded states. NOT 401 (that's a real "not authed").
function isRetryable(status: number, isHtml: boolean): boolean {
  return (
    isHtml ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    status === 0 ||
    status === 500 // 500 can be transient (DB blip) — retry once
  )
}

// 401 is NEVER retryable — it means the JWT is invalid/expired/revoked.
function isAuthFailure(status: number): boolean {
  return status === 401 || status === 403
}

async function request<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const isFormData = options.body instanceof FormData
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(options.headers as Record<string, string>),
  }
  if (!isFormData && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json"
  }

  let lastError: ApiError | null = null
  const startTime = Date.now()

  for (let attempt = 0; ; attempt++) {
    // Stop retrying if we've exceeded the total duration
    const elapsed = Date.now() - startTime
    if (attempt > 0 && elapsed >= MAX_RETRY_DURATION_MS) {
      break
    }

    try {
      const res = await fetch(path, {
        ...options,
        headers,
        credentials: "include",
      })
      const text = await res.text()
      let data: any = null

      if (text) {
        const trimmed = text.trimStart()
        const isHtml =
          trimmed.startsWith("<!") ||
          trimmed.startsWith("<html") ||
          trimmed.startsWith("<!DOCTYPE") ||
          trimmed.startsWith("<HTML")

        if (isHtml) {
          // HTML response — server is likely restarting. Retry if within
          // the time budget; otherwise throw a clear error.
          if (elapsed < MAX_RETRY_DURATION_MS) {
            const backoff = Math.min(
              INITIAL_BACKOFF_MS * Math.pow(2, attempt),
              MAX_BACKOFF_MS,
            )
            console.warn(
              `[api] ${path} returned HTML (attempt ${attempt + 1}), retrying in ${backoff}ms...`,
            )
            await sleep(backoff)
            continue
          }
          throw new ApiError(
            res.status || 502,
            res.status === 404
              ? `Endpoint not found (404).`
              : `Server returned HTML instead of JSON (HTTP ${res.status}). The dev server may be restarting or crashed. Please wait a moment and try again.`,
          )
        }

        try {
          data = JSON.parse(text)
        } catch {
          if (elapsed < MAX_RETRY_DURATION_MS) {
            const backoff = Math.min(
              INITIAL_BACKOFF_MS * Math.pow(2, attempt),
              MAX_BACKOFF_MS,
            )
            console.warn(
              `[api] ${path} returned non-JSON (attempt ${attempt + 1}), retrying in ${backoff}ms...`,
            )
            await sleep(backoff)
            continue
          }
          throw new ApiError(
            res.status || 502,
            `Server returned an invalid response (HTTP ${res.status}).`,
          )
        }
      }

      // ─── 503 Service Unavailable — server is restarting, RETRY ──────────
      // The /me route returns 503 when the DB is down but the JWT is valid.
      // We retry for up to 75s so the user's session is preserved.
      if (res.status === 503 && elapsed < MAX_RETRY_DURATION_MS) {
        const backoff = Math.min(
          INITIAL_BACKOFF_MS * Math.pow(2, attempt),
          MAX_BACKOFF_MS,
        )
        console.warn(
          `[api] ${path} returned 503 (DB down, attempt ${attempt + 1}), retrying in ${backoff}ms...`,
        )
        await sleep(backoff)
        continue
      }

      // ─── 502/504 — gateway errors, RETRY ──────────────────────────────
      if ((res.status === 502 || res.status === 504) && elapsed < MAX_RETRY_DURATION_MS) {
        const backoff = Math.min(
          INITIAL_BACKOFF_MS * Math.pow(2, attempt),
          MAX_BACKOFF_MS,
        )
        console.warn(
          `[api] ${path} returned ${res.status} (attempt ${attempt + 1}), retrying in ${backoff}ms...`,
        )
        await sleep(backoff)
        continue
      }

      // ─── 401/403 — REAL auth failure, DON'T retry ─────────────────────
      // The JWT is invalid/expired/revoked. Throw immediately so the
      // frontend can clearAuth() and redirect to login.
      if (!res.ok && isAuthFailure(res.status)) {
        throw new ApiError(
          res.status,
          data?.error || data?.message || `Not authenticated (${res.status})`,
        )
      }

      // ─── Other non-OK — throw with the server's error message ──────────
      if (!res.ok) {
        throw new ApiError(
          res.status,
          data?.error || data?.message || `Request failed (${res.status})`,
        )
      }

      return data as T
    } catch (err: any) {
      // Network error (server completely down) — retry with backoff
      if (err instanceof TypeError && elapsed < MAX_RETRY_DURATION_MS) {
        const backoff = Math.min(
          INITIAL_BACKOFF_MS * Math.pow(2, attempt),
          MAX_BACKOFF_MS,
        )
        console.warn(
          `[api] ${path} network error (attempt ${attempt + 1}), retrying in ${backoff}ms...`,
        )
        await sleep(backoff)
        lastError = new ApiError(503, "Server is restarting. Please wait a moment.")
        continue
      }
      if (err instanceof ApiError) {
        lastError = err
        // If it's a retryable ApiError, continue; if auth failure, throw now
        if (isRetryable(err.status, false) && elapsed < MAX_RETRY_DURATION_MS && err.status !== 401 && err.status !== 403) {
          await sleep(Math.min(INITIAL_BACKOFF_MS * Math.pow(2, attempt), MAX_BACKOFF_MS))
          continue
        }
        throw err
      }
      throw err
    }
  }

  throw lastError || new ApiError(503, "Server is still restarting. Please wait a moment and try again.")
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PATCH", body: body ? JSON.stringify(body) : undefined }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PUT", body: body ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
  upload: <T>(path: string, formData: FormData) =>
    request<T>(path, { method: "POST", body: formData, headers: {} }),
}

// ─── Typed response interfaces ────────────────────────────────────────────────
export interface UserScope {
  allowedChannelIds: string[] | null
  allowedLabelIds: string[] | null
  maskPhoneNumbers: boolean
  canSendReplies: boolean
  canManageTeam: boolean
  canUseBulkActions: boolean
}

export interface ActiveAiRoleItem {
  roleId: string
  roleName: string
  isActive: boolean
  autonomyTier: number
  monthlyFee: number
}

export interface MeResponse {
  user: {
    id: string
    email: string
    name: string | null
    role: string
    isActive: boolean
    scope: UserScope | null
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
  }
  chatbot: {
    id: string
    name: string
    avatarUrl: string | null
    brandColor: string
    tone: string
    welcomeMsg: string
    fallbackMsg: string
    escalationMsg: string
    language: string
    businessHoursStart: string
    businessHoursEnd: string
    isActive: boolean
  } | null
  onboarding: {
    step1Named: boolean
    step2Uploaded: boolean
    step3Whatsapp: boolean
    step4Widget: boolean
    step5Test: boolean
    completedAt: string | null
  } | null
  subscription: {
    plan: string
    status: string
    amount: number
    currentPeriodEnd: string | null
  } | null
  plan: PlanConfig
  needsBusinessSetup?: boolean
  activeAiRoles?: ActiveAiRoleItem[]
}
