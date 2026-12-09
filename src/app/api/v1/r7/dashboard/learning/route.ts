import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { getOwnerPreferences } from "@/lib/r7-assistant/learning-service"

// GET /api/v1/r7/dashboard/learning
//
// Returns the learning feedback data (preferences + approval rates + active hours)
// for the R7 dashboard's Learning sub-tab.

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const prefs = await getOwnerPreferences(ctx.tenantId)

    return NextResponse.json({
      preferredLanguage: prefs.preferredLanguage,
      preferredBriefingHour: prefs.preferredBriefingHour,
      voiceResponseEnabled: prefs.voiceResponseEnabled,
      ignoredItems: prefs.ignoredItems,
      preferredItems: prefs.preferredItems,
      approvalRates: prefs.approvalRates,
      activeHours: prefs.activeHours,
    })
  } catch (err: any) {
    console.error("[r7/dashboard/learning] GET failed:", err?.message || err)
    return NextResponse.json(
      { error: String(err?.message || err).slice(0, 200) },
      { status: 500 },
    )
  }
}
