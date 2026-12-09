import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { checkComplianceStatus } from "@/lib/r7-assistant/compliance-tracker"

// GET /api/v1/r7/compliance
//
// List compliance items for the tenant. Returns all R7ComplianceTracker rows
// with their status + daysUntilDue.

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const items = await checkComplianceStatus(ctx.tenantId)
    return NextResponse.json({ items, total: items.length })
  } catch (err: any) {
    console.error("[r7/compliance] GET failed:", err?.message || err)
    return NextResponse.json(
      { error: String(err?.message || err).slice(0, 200) },
      { status: 500 },
    )
  }
}
