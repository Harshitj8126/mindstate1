import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { startServiceRequest } from "@/lib/msme-erp/service-request-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const request = await startServiceRequest(ctx.tenant.id, id)
    return json({ request })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to start service request", 422)
  }
}
