import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { checkDelayedReceipts } from "@/lib/msme-erp/samadhaan-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const asOfDate = url.searchParams.get("asOfDate") ? new Date(url.searchParams.get("asOfDate")!) : new Date()
  try {
    const delayed = await checkDelayedReceipts(ctx.tenant.id, asOfDate)
    return json({ delayedReceipts: delayed })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch delayed receipts", 422)
  }
}
