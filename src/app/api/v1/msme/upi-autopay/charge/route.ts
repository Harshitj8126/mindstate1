import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { chargeSubscriptions } from "@/lib/msme-erp/upi-autopay-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const result = await chargeSubscriptions(ctx.tenant.id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to charge subscriptions", 422)
  }
}
