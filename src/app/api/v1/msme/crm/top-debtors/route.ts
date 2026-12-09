import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getTopDebtors } from "@/lib/msme-erp/crm-msme-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const limitParam = url.searchParams.get("limit")
  const limit = limitParam ? parseInt(limitParam) : 10
  try {
    const debtors = await getTopDebtors(ctx.tenant.id, limit)
    return json({ debtors })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch top debtors", 422)
  }
}
