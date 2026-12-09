import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { approveOcr } from "@/lib/msme-erp/invoice-ocr-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await approveOcr(ctx.tenant.id, id)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to approve OCR", 422)
  }
}
