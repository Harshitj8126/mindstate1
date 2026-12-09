import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getOcrHistory } from "@/lib/msme-erp/invoice-ocr-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const history = await getOcrHistory(ctx.tenant.id)
    return json({ history })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch OCR history", 422)
  }
}
