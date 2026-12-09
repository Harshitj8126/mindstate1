// Merchant returns — list + detail
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listReturns, getReturn } from "@/lib/returns-refunds-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const result = await listReturns(ctx.tenant.id, { status: sp.get("status") || undefined }, { limit: Number(sp.get("limit") || 20), offset: Number(sp.get("offset") || 0) })
  return json(result)
}
