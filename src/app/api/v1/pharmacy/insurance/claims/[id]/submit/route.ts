import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { submitClaim } from "@/lib/pharmacy-erp/insurance-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await submitClaim(id)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to submit claim", 422)
  }
}
