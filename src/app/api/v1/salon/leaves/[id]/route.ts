import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { approveLeave, rejectLeave } from "@/lib/salon-payroll"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/salon/leaves/[id]?action=approve|reject
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { id } = await params

  const action = req.nextUrl.searchParams.get("action") || "approve"
  const body = await req.json().catch(() => ({}))
  const schema = z.object({ reason: z.string().optional() })
  const parsed = schema.safeParse(body)

  if (action === "approve") {
    const result = await approveLeave(id, ctx.user.id)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ leave: result.data })
  }
  if (action === "reject") {
    const result = await rejectLeave(id, ctx.user.id, parsed.data?.reason)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ leave: result.data })
  }
  return errorResponse("Unknown action", 400)
}
