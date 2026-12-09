import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getTopCreditors } from "@/lib/msme-erp/crm-msme-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const limitParam = url.searchParams.get("limit")
  const limit = limitParam ? parseInt(limitParam) : 10
  try {
    const creditors = await getTopCreditors(ctx.tenant.id, limit)
    return json({ creditors })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch top creditors", 422)
  }
}
