import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { scanAbhaQR } from "@/lib/pharmacy-erp/abdm-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const { qrData } = body || {}
  if (!qrData || typeof qrData !== "string") return errorResponse("qrData is required", 422)
  try {
    const parsed = scanAbhaQR(qrData)
    return json({ parsed })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to scan ABHA QR", 422)
  }
}
