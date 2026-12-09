import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

function safeParse(raw: string | null): any {
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return null }
}

// ─── GET /api/v1/electronics/whatsapp-catalog/status ────────────────────────────
// Catalog sync status — last sync event + last clear event for this tenant.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const [syncEvent, clearEvent] = await Promise.all([
    db.analyticsEvent.findFirst({
      where: { tenantId: ctx.tenant.id, eventType: "whatsapp_catalog_sync" },
      orderBy: { createdAt: "desc" },
    }),
    db.analyticsEvent.findFirst({
      where: { tenantId: ctx.tenant.id, eventType: "whatsapp_catalog_clear" },
      orderBy: { createdAt: "desc" },
    }),
  ])

  return json({
    status: {
      lastSync: syncEvent ? { at: syncEvent.createdAt, properties: safeParse(syncEvent.properties) } : null,
      lastClear: clearEvent ? { at: clearEvent.createdAt, properties: safeParse(clearEvent.properties) } : null,
      hasCatalog: !!syncEvent && (!clearEvent || clearEvent.createdAt < syncEvent.createdAt),
    },
  })
}
