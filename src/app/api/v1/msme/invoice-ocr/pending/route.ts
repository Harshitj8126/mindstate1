import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getPendingOcr } from "@/lib/msme-erp/invoice-ocr-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const pending = await getPendingOcr(ctx.tenant.id)
    return json({ pending })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch pending OCR", 422)
  }
}
