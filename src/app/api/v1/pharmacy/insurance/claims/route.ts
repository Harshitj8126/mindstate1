import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getClaims } from "@/lib/pharmacy-erp/insurance-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const status = url.searchParams.get("status") || undefined
  try {
    const claims = await getClaims(ctx.tenant.id, status)
    return json({ claims })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch claims", 422)
  }
}
