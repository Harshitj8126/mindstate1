import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { resolveAnomalyAlert } from "@/lib/r6-backoffice/orchestrator"

export const runtime = "nodejs"

// POST /api/v1/r6/anomalies/[id]/resolve
//
// Body: { resolution: "acknowledged" | "false_positive" | "resolved" }
//
// Marks an anomaly alert as resolved + sets resolvedAt. Called by the dashboard
// when the owner clicks "Acknowledge", "False Positive", or "Resolved".

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const body = await req.json().catch(() => ({}))
    const resolution = body.resolution

    // Validate resolution
    if (!["acknowledged", "false_positive", "resolved"].includes(resolution)) {
      return NextResponse.json({ error: "Invalid resolution. Must be: acknowledged | false_positive | resolved" }, { status: 400 })
    }

    const success = await resolveAnomalyAlert(params.id, ctx.tenantId, resolution)
    if (!success) {
      return NextResponse.json({ error: "Anomaly alert not found or not owned by this tenant" }, { status: 404 })
    }

    return NextResponse.json({
      ok: true,
      alertId: params.id,
      resolution,
      resolvedAt: new Date().toISOString(),
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
