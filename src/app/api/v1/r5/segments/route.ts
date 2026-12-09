import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// GET /api/v1/r5/segments — list auto-segmented customer segments
//
// Returns all Segment rows for the tenant (both auto + manual), with the
// member count + the segment definition (criteria) + sample members.

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const segments = await db.segment.findMany({
      where: { tenantId: ctx.tenantId },
      select: {
        id: true, name: true, description: true, criteria: true,
        isAuto: true, memberCount: true, createdAt: true, updatedAt: true,
      },
      orderBy: [{ isAuto: "desc" }, { memberCount: "desc" }],
    })

    return NextResponse.json({ segments, total: segments.length })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
