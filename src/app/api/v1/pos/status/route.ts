import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export const runtime = "nodejs"

// GET /api/v1/pos/status — POS connection status + last sync info
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const connection = await db.posConnection.findFirst({
    where: { tenantId: ctx.tenant.id },
    include: { syncLogs: { orderBy: { startedAt: "desc" }, take: 5 } },
  })

  const skuCount = await db.inventoryItem.count({ where: { tenantId: ctx.tenant.id } })
  const outOfStock = await db.inventoryItem.count({ where: { tenantId: ctx.tenant.id, isAvailable: false } })

  return json({
    connection: connection ? {
      id: connection.id,
      provider: connection.provider,
      isConnected: connection.isConnected,
      lastSyncAt: connection.syncLogs[0]?.startedAt || null,
      lastSyncStatus: connection.syncLogs[0]?.status || null,
    } : null,
    stats: { skuCount, outOfStock },
  })
}
