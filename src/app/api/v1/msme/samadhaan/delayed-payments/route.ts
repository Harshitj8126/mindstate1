import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { checkDelayedPayments } from "@/lib/msme-erp/samadhaan-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const asOfDate = url.searchParams.get("asOfDate") ? new Date(url.searchParams.get("asOfDate")!) : new Date()
  try {
    const delayed = await checkDelayedPayments(ctx.tenant.id, asOfDate)
    return json({ delayedPayments: delayed })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch delayed payments", 422)
  }
}
