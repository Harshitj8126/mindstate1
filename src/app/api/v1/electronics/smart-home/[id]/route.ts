import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getRegistrationById } from "@/lib/elec-erp/smart-home-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/smart-home/[id] ─────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const registration = await getRegistrationById(ctx.tenant.id, id)
    if (!registration) return errorResponse("Smart-home registration not found", 404)
    return json({ registration })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch smart-home registration", 422)
  }
}
