import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { fileFiling } from "@/lib/msme-erp/samadhaan-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const filing = await fileFiling(ctx.tenant.id, id)
    return json({ filing })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to file", 422)
  }
}
