import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { runWarrantyOcr } from "@/lib/elec-erp/warranty-ocr-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/warranty-cards/[id]/ocr ──────────────────────────
// Run Z.AI VLM OCR on a single warranty card image.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await runWarrantyOcr(ctx.tenant.id, id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to run warranty OCR", 422)
  }
}
