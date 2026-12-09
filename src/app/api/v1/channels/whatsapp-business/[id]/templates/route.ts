import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listMessageTemplates } from "@/lib/whatsapp-business-service"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/channels/whatsapp-business/[id]/templates
// Owner-only. Lists the approved message templates for the WABA from Meta.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can list WhatsApp Business templates", 403)
  }
  const { id } = await params
  const result = await listMessageTemplates(ctx.tenant.id, id)
  if (!result.success) {
    return errorResponse(result.error || "Failed to list templates", 400)
  }
  return json({ templates: result.templates })
}
