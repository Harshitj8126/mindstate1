import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { submitMudraApplication } from "@/lib/msme-erp/mudra-application-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await submitMudraApplication(ctx.tenant.id, id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to submit MUDRA application", 422)
  }
}
