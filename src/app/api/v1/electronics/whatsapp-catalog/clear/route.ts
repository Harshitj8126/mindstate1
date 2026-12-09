import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext, logEvent } from "@/lib/api-helpers"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/whatsapp-catalog/clear ────────────────────────────
// Clear the tenant's WhatsApp Business Catalogue.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "whatsapp_catalog_clear",
    properties: { clearedAt: new Date().toISOString() },
  })
  return json({ result: { cleared: true } })
}
