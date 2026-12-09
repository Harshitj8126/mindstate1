import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { completeToken } from "@/lib/salon-waitlist"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/salon/walk-in-queue/[id]?action=complete|convert
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { id } = await params

  const action = req.nextUrl.searchParams.get("action") || "complete"
  const body = await req.json().catch(() => ({}))

  if (action === "complete") {
    const result = await completeToken(id, body.convertToAppointment === true ? {
      customerPhone: body.customerPhone,
      serviceId: body.serviceId,
    } : undefined)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ token: result.data })
  }
  if (action === "leave") {
    await db.salonWalkInToken.update({ where: { id }, data: { status: "left" } })
    return json({ success: true })
  }
  return errorResponse("Unknown action", 400)
}
