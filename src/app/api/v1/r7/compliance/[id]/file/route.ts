import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { markComplianceFiled } from "@/lib/r7-assistant/compliance-tracker"

// POST /api/v1/r7/compliance/[id]/file
//
// Mark a compliance item as filed. Phase 5 Do Not #2: R7 never auto-files —
// this route is called only when the owner explicitly clicks "File" in the
// dashboard.

export const runtime = "nodejs"

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const result = await markComplianceFiled(
      ctx.tenantId,
      params.id,
      ctx.userId || "dashboard_owner",
    )

    if (!result.filed) {
      return NextResponse.json(
        { error: result.error || "Could not file the compliance item" },
        { status: 400 },
      )
    }

    return NextResponse.json({
      ok: true,
      filed: true,
      nextItemSeeded: result.nextItemSeeded,
    })
  } catch (err: any) {
    console.error("[r7/compliance/[id]/file] POST failed:", err?.message || err)
    return NextResponse.json(
      { error: String(err?.message || err).slice(0, 200) },
      { status: 500 },
    )
  }
}
