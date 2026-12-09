// POST /api/v1/coaching/parent-otp/verify — verify OTP + issue parent JWT
// PUBLIC route — no getAuthContext.
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { verifyOtp } from "@/lib/coaching-erp/parent-otp-service"

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  if (!body.tenantId) return errorResponse("tenantId is required", 400)
  if (!body.parentPhone) return errorResponse("parentPhone is required", 400)
  if (!body.otpCode) return errorResponse("otpCode is required", 400)
  try {
    const result = await verifyOtp(body.tenantId, body.parentPhone, body.otpCode)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to verify OTP", 422)
  }
}
