import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getByToken } from "@/lib/elec-erp/invoice-qr-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/invoice-qr/by-token ─────────────────────────────
// PUBLIC — no auth (customer-facing web app). Query: qrToken.
export async function GET(req: NextRequest) {
  const qrToken = req.nextUrl.searchParams.get("qrToken")
  if (!qrToken) return errorResponse("qrToken query parameter is required", 422)
  try {
    const payload = await getByToken(qrToken)
    if (!payload) return errorResponse("QR code not found", 404)
    return json(payload)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch invoice by QR token", 422)
  }
}
