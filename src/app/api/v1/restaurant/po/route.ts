import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listPOs, generateAutoPOs } from "@/lib/restaurant-erp/po-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── GET /api/v1/restaurant/po ────────────────────────────────────────────────
// List POs with optional filters: ?status= &vendorId= &branchId= &limit= &offset=
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant module is only available for restaurant businesses",
      403,
    )
  }

  const sp = req.nextUrl.searchParams
  const result = await listPOs(ctx.tenant.id, {
    status: sp.get("status") || undefined,
    vendorId: sp.get("vendorId") || undefined,
    branchId: sp.get("branchId") || undefined,
    limit: sp.get("limit") ? Number(sp.get("limit")) : undefined,
    offset: sp.get("offset") ? Number(sp.get("offset")) : undefined,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data, 200)
}

// ─── POST /api/v1/restaurant/po ───────────────────────────────────────────────
// Generate auto-POs from demand forecast + reorder points. Approval-Gated —
// drafted POs are status="approval_pending" (NOT auto-sent).
const generateSchema = z.object({
  branchId: z.string().optional(),
  daysAhead: z.number().int().min(1).max(30).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant module is only available for restaurant businesses",
      403,
    )
  }

  const body = await req.json().catch(() => ({}))
  const parsed = generateSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await generateAutoPOs(ctx.tenant.id, parsed.data)
  if (!result.success) return errorResponse(result.error, 400)
  return json({ draftedPOs: result.data }, 201)
}
