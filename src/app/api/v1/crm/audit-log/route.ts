import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getCrmAuditLog } from "@/lib/real-estate-audit-log"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/audit-log?entityType=...&entityId=...&action=...&actorId=...&limit=50&offset=0
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const sp = req.nextUrl.searchParams
  const limitStr = sp.get("limit")
  const offsetStr = sp.get("offset")
  const fromStr = sp.get("from")
  const toStr = sp.get("to")

  const filters = {
    entityType: sp.get("entityType") || undefined,
    entityId: sp.get("entityId") || undefined,
    action: sp.get("action") || undefined,
    actorId: sp.get("actorId") || undefined,
    from: fromStr ? new Date(fromStr) : undefined,
    to: toStr ? new Date(toStr) : undefined,
    limit: limitStr ? parseInt(limitStr, 10) : 50,
    offset: offsetStr ? parseInt(offsetStr, 10) : 0,
  }

  const result = await getCrmAuditLog(ctx.tenant.id, filters)
  return json(result)
}
