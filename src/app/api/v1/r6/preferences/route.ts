import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// GET /api/v1/r6/preferences — read R6BackOfficePreferences for the tenant

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    let prefs = await db.r6BackOfficePreferences.findUnique({
      where: { tenantId: ctx.tenantId },
    }).catch(() => null)

    // Auto-create with defaults if missing (idempotent — same as initializeR6OnActivation)
    if (!prefs) {
      try {
        const { initializeR6OnActivation } = await import("@/lib/r6-backoffice/initialization")
        await initializeR6OnActivation(ctx.tenantId)
        prefs = await db.r6BackOfficePreferences.findUnique({
          where: { tenantId: ctx.tenantId },
        }).catch(() => null)
      } catch {}
    }

    return NextResponse.json({
      preferences: prefs || {
        tenantId: ctx.tenantId,
        preferredReportHour: 9,
        preferredComplianceLeadDays: 7,
        approvedReportTypes: null,
        preferredReminderTone: null,
        preferredLanguage: null,
        ignoredAnomalyTypes: null,
        lastDailyReportAt: null,
        lastComplianceCheckAt: null,
        lastCashFlowForecastAt: null,
      },
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}

// PATCH /api/v1/r6/preferences — update R6BackOfficePreferences
//
// Body: {
//   preferredReportHour?: number (0-23),
//   preferredReminderTone?: string ("gentle" | "firm" | "final_notice"),
//   preferredLanguage?: string ("auto" | "en" | "hi" | "ta" | ...),
//   preferredComplianceLeadDays?: number (1-30),
// }

export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const body = await req.json().catch(() => ({}))

    // Validate + extract updatable fields
    const updateData: any = {}
    if (typeof body.preferredReportHour === "number" && body.preferredReportHour >= 0 && body.preferredReportHour <= 23) {
      updateData.preferredReportHour = Math.round(body.preferredReportHour)
    }
    if (typeof body.preferredReminderTone === "string" && ["gentle", "firm", "final_notice"].includes(body.preferredReminderTone)) {
      updateData.preferredReminderTone = body.preferredReminderTone
    }
    if (typeof body.preferredLanguage === "string") {
      updateData.preferredLanguage = body.preferredLanguage
    }
    if (typeof body.preferredComplianceLeadDays === "number" && body.preferredComplianceLeadDays >= 1 && body.preferredComplianceLeadDays <= 30) {
      updateData.preferredComplianceLeadDays = Math.round(body.preferredComplianceLeadDays)
    }

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json({ error: "No valid fields to update" }, { status: 400 })
    }

    // Upsert (create with defaults if missing, then update)
    const prefs = await db.r6BackOfficePreferences.upsert({
      where: { tenantId: ctx.tenantId },
      create: { tenantId: ctx.tenantId, ...updateData },
      update: updateData,
    })

    return NextResponse.json({ ok: true, preferences: prefs })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
