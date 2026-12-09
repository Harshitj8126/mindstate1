import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getAllLtv } from "@/lib/msme-erp/crm-msme-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const tier = url.searchParams.get("tier") || undefined
  try {
    const ltv = await getAllLtv(ctx.tenant.id, tier)
    return json({ ltv })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list LTV records", 422)
  }
}
