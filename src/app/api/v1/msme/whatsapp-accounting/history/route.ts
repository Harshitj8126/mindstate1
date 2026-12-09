import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCommandHistory } from "@/lib/msme-erp/whatsapp-accounting-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const history = await getCommandHistory(ctx.tenant.id)
    return json({ history })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch WhatsApp command history", 422)
  }
}
