import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { filePfEsiReturn } from "@/lib/msme-erp/payroll-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const ret = await filePfEsiReturn(ctx.tenant.id, id)
    return json({ return: ret })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to file PF/ESI return", 422)
  }
}
