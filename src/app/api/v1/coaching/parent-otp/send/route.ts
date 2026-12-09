// GET /api/v1/coaching/parent-otp/send?parentPhone=... — send OTP via WhatsApp
// PUBLIC route — no getAuthContext (parent is NOT a logged-in user).
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { sendOtp } from "@/lib/coaching-erp/parent-otp-service"

export async function GET(req: NextRequest) {
  const parentPhone = req.nextUrl.searchParams.get("parentPhone")
  const tenantId = req.nextUrl.searchParams.get("tenantId")
  if (!parentPhone) return errorResponse("parentPhone is required", 400)
  if (!tenantId) return errorResponse("tenantId is required", 400)
  try {
    const result = await sendOtp(tenantId, parentPhone)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to send OTP", 422)
  }
}
