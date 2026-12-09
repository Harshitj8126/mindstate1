import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { issueChallan57F4 } from "@/lib/msme-erp/job-work-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await issueChallan57F4(ctx.tenant.id, id)
    return json(result, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to issue 57F4 challan", 422)
  }
}
