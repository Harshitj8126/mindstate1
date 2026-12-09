import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

// GET /api/v1/r7/preferences
// PATCH /api/v1/r7/preferences
//
// Get or update the owner's R7 preferences (language, briefing hour, voice toggle,
// ignored/preferred items, approval rates, active hours).

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const prefs = await db.r7OwnerPreferences.findUnique({
      where: { tenantId: ctx.tenantId },
    })

    if (!prefs) {
      // Return defaults if not set yet
      return NextResponse.json({
        preferredLanguage: "auto",
        preferredBriefingHour: 9,
        voiceResponseEnabled: false,
        ignoredItems: [],
        preferredItems: [],
        approvalRates: {},
        activeHours: { morning: 0.25, afternoon: 0.25, evening: 0.25, night: 0.25 },
      })
    }

    return NextResponse.json({
      preferredLanguage: prefs.preferredLanguage,
      preferredBriefingHour: prefs.preferredBriefingHour,
      voiceResponseEnabled: prefs.voiceResponseEnabled,
      ignoredItems: prefs.ignoredItems ? safeParse(prefs.ignoredItems, []) : [],
      preferredItems: prefs.preferredItems ? safeParse(prefs.preferredItems, []) : [],
      approvalRates: prefs.approvalRates ? safeParse(prefs.approvalRates, {}) : {},
      activeHours: prefs.activeHoursJson ? safeParse(prefs.activeHoursJson, {}) : {},
    })
  } catch (err: any) {
    console.error("[r7/preferences] GET failed:", err?.message || err)
    return NextResponse.json(
      { error: String(err?.message || err).slice(0, 200) },
      { status: 500 },
    )
  }
}

export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const body = await req.json().catch(() => ({}))
    const update: any = {}

    if (typeof body.preferredLanguage === "string") {
      update.preferredLanguage = body.preferredLanguage
    }
    if (typeof body.preferredBriefingHour === "number") {
      update.preferredBriefingHour = Math.max(0, Math.min(23, body.preferredBriefingHour))
    }
    if (typeof body.voiceResponseEnabled === "boolean") {
      update.voiceResponseEnabled = body.voiceResponseEnabled
    }
    if (Array.isArray(body.ignoredItems)) {
      update.ignoredItems = JSON.stringify(body.ignoredItems)
    }
    if (Array.isArray(body.preferredItems)) {
      update.preferredItems = JSON.stringify(body.preferredItems)
    }
    if (typeof body.resetLearning === "boolean" && body.resetLearning) {
      // Reset learning — clear all learning-derived fields
      update.ignoredItems = JSON.stringify([])
      update.preferredItems = JSON.stringify([])
      update.approvalRates = JSON.stringify({})
      update.activeHoursJson = JSON.stringify({})
      update.preferredLanguage = "auto"
    }

    const prefs = await db.r7OwnerPreferences.upsert({
      where: { tenantId: ctx.tenantId },
      create: {
        tenantId: ctx.tenantId,
        ...update,
      },
      update,
    })

    return NextResponse.json({ ok: true, preferences: prefs })
  } catch (err: any) {
    console.error("[r7/preferences] PATCH failed:", err?.message || err)
    return NextResponse.json(
      { error: String(err?.message || err).slice(0, 200) },
      { status: 500 },
    )
  }
}

function safeParse<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try { return JSON.parse(s) as T } catch { return fallback }
}
