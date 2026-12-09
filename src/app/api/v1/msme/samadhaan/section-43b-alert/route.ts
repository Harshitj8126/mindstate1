import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { checkSection43BhAlert } from "@/lib/msme-erp/samadhaan-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const alerts = await checkSection43BhAlert(ctx.tenant.id)
    return json({ alerts })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch Section 43B(h) alerts", 422)
  }
}
