import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { freezeMembership, transferMembership } from "@/lib/salon-membership"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/salon/memberships/[id]/freeze
// Body: { days: number }
// POST /api/v1/salon/memberships/[id]/transfer
// Body: { newCustomerId: string }
// PATCH /api/v1/salon/memberships/[id] — generic state update

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { id } = await params

  const action = req.nextUrl.searchParams.get("action") || "freeze"
  const body = await req.json().catch(() => ({}))

  if (action === "freeze") {
    const schema = z.object({ days: z.number().int().min(1).max(90) })
    const parsed = schema.safeParse(body)
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)
    const result = await freezeMembership(id, parsed.data.days)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ membership: result.data })
  }
  if (action === "transfer") {
    const schema = z.object({ newCustomerId: z.string() })
    const parsed = schema.safeParse(body)
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)
    const result = await transferMembership(id, parsed.data.newCustomerId)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ membership: result.data })
  }
  return errorResponse("Unknown action. Use ?action=freeze or ?action=transfer", 400)
}
