import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { recallCheck } from "@/lib/elec-erp/serial-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/serials/recall-check ────────────────────────────
// query: batchNo
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const batchNo = req.nextUrl.searchParams.get("batchNo") || undefined
  try {
    const result = await recallCheck(ctx.tenant.id, batchNo)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to check recall", 422)
  }
}
