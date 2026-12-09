import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getClaimStatus, getClaimDetail } from "@/lib/pharmacy-erp/insurance-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const url = new URL(req.url)
    const detail = url.searchParams.get("detail") === "true"
    if (detail) {
      const claim = await getClaimDetail(id)
      if (!claim) return errorResponse("Claim not found", 404)
      return json(claim)
    }
    const status = await getClaimStatus(id)
    return json(status)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch claim status", 422)
  }
}
