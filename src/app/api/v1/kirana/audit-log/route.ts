import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getAuditLog } from "@/lib/kirana-audit-log"

// ─── GET /api/v1/kirana/audit-log?entityType=&entityId=&action=&userId=&from=&to=&limit=&offset= ──
// List tamper-evident audit log entries for the tenant. Each row carries a
// SHA-256 hash + previousHash forming a chain — use /audit-log/verify to check
// chain integrity.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const entityType = params.get("entityType") || undefined
  const entityId = params.get("entityId") || undefined
  const action = params.get("action") || undefined
  const userId = params.get("userId") || undefined
  const fromStr = params.get("from")
  const toStr = params.get("to")
  const limit = Math.min(1000, Math.max(1, Number(params.get("limit") || 50)))
  const offset = Math.max(0, Number(params.get("offset") || 0))

  let from: Date | undefined
  let to: Date | undefined
  if (fromStr) {
    from = new Date(fromStr)
    if (isNaN(from.getTime())) return errorResponse("Invalid 'from' date", 422)
  }
  if (toStr) {
    to = new Date(toStr)
    if (isNaN(to.getTime())) return errorResponse("Invalid 'to' date", 422)
  }

  try {
    const result = await getAuditLog(ctx.tenant.id, {
      entityType,
      entityId,
      action,
      userId,
      from,
      to,
      limit,
      offset,
    })
    return json({ ...result, limit, offset })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch audit log", 500)
  }
}
