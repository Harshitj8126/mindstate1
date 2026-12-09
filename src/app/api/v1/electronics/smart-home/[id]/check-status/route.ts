import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { checkRegistrationStatus } from "@/lib/elec-erp/smart-home-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/smart-home/[id]/check-status ──────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const registration = await checkRegistrationStatus(ctx.tenant.id, id)
    return json({ registration })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to check registration status", 422)
  }
}
