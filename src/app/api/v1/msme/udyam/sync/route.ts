import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { syncFromUdyamPortal } from "@/lib/msme-erp/udyam-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const profile = await syncFromUdyamPortal(ctx.tenant.id)
    return json({ profile })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to sync from Udyam portal", 422)
  }
}
