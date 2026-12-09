"use client"

// Client-side API helper for calling /api/v1 endpoints with JWT (cookie-based).

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const isFormData = options.body instanceof FormData
  const headers: Record<string, string> = { ...(options.headers as Record<string, string>) }
  if (!isFormData && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json"
  }
  const res = await fetch(path, {
    ...options,
    headers,
    credentials: "include",
  })
  const text = await res.text()
  const data = text ? JSON.parse(text) : null
  if (!res.ok) {
    throw new ApiError(res.status, data?.error || data?.message || `Request failed (${res.status})`)
  }
  return data as T
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PATCH", body: body ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
  upload: <T>(path: string, formData: FormData) =>
    request<T>(path, { method: "POST", body: formData, headers: {} }),
}

// ─── Typed response interfaces ────────────────────────────────────────────────
export interface MeResponse {
  user: { id: string; email: string; name: string | null; role: string }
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
}
