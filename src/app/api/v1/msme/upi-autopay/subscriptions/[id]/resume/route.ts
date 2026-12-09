import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { resumeSubscription } from "@/lib/msme-erp/upi-autopay-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const subscription = await resumeSubscription(ctx.tenant.id, id)
    return json({ subscription })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to resume subscription", 422)
  }
}
