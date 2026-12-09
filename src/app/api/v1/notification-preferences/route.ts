import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, errorResponse } from "@/lib/api-helpers"

// ─── GET /api/v1/notification-preferences ────────────────────────────────────
// Returns the tenant's notification preferences for all types.

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const prefs = await db.notificationPreference.findMany({
    where: { tenantId: ctx.tenant.id },
  })

  const NOTIFICATION_TYPES = ["order_placed", "payment_received", "low_stock", "weekly_offer"]
  const result = NOTIFICATION_TYPES.map((type) => {
    const pref = prefs.find((p) => p.type === type)
    return {
      type,
      push: pref?.push ?? true,
      whatsapp: pref?.whatsapp ?? true,
      inApp: pref?.inApp ?? true,
    }
  })

  return NextResponse.json({ preferences: result })
}

// ─── POST /api/v1/notification-preferences ──────────────────────────────────
// Updates a notification preference.
// Body: { type: "order_placed", push: false, whatsapp: true, inApp: true }

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const { type, push, whatsapp, inApp } = body

  if (!type) return errorResponse("Missing notification type", 422)

  const pref = await db.notificationPreference.upsert({
    where: { tenantId_type: { tenantId: ctx.tenant.id, type } },
    create: {
      tenantId: ctx.tenant.id,
      type,
      push: push ?? true,
      whatsapp: whatsapp ?? true,
      inApp: inApp ?? true,
    },
    update: {
      push: push ?? true,
      whatsapp: whatsapp ?? true,
      inApp: inApp ?? true,
    },
  })

  return NextResponse.json({ success: true, preference: pref })
}
