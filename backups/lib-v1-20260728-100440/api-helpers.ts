import { NextRequest, NextResponse } from "next/server"
import { db } from "./db"
import { getAuthFromRequest, signToken, type TokenPayload } from "./auth"
import { PLANS, type PlanTier } from "./plans"

// ─── Auth-protected route helper ──────────────────────────────────────────────
export interface AuthContext {
  payload: TokenPayload
  user: { id: string; email: string; name: string | null; role: string; tenantId: string }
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
}

export async function getAuthContext(req: Request): Promise<AuthContext | null> {
  const payload = getAuthFromRequest(req)
  if (!payload) return null
  const user = await db.user.findUnique({
    where: { id: payload.userId },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      tenantId: true,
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
        },
      },
    },
  })
  if (!user || !user.tenant) return null
  return {
    payload,
    user: { id: user.id, email: user.email, name: user.name, role: user.role, tenantId: user.tenantId },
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
export function getPlan(tier: string): PlanTier {
  return (PLANS as any)[tier] ? (tier as PlanTier) : "growth"
}

export function getPlanConfig(tier: string) {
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
