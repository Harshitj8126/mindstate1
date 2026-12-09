import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const connection = await db.posConnection.findFirst({
    where: { tenantId: ctx.tenant.id },
    include: { syncLogs: { orderBy: { startedAt: "desc" }, take: 20 } },
  })
  if (!connection) return json({ connection: null })

  const skuCount = await db.inventoryItem.count({ where: { tenantId: ctx.tenant.id } })
  const outOfStock = await db.inventoryItem.count({ where: { tenantId: ctx.tenant.id, isAvailable: false } })

  return json({
    connection: {
      ...connection,
      config: JSON.parse(connection.config || "{}"),
      skuCount,
      outOfStock,
      syncLogs: connection.syncLogs.map((l) => ({
        id: l.id,
        status: l.status,
        itemsSynced: l.itemsSynced,
        message: l.message,
        startedAt: l.startedAt.toISOString(),
        completedAt: l.completedAt?.toISOString() || null,
      })),
    },
  })
}

export async function POST(req: NextRequest) {
  // Manual sync trigger — for demo, just mark a successful sync with current inventory
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const connection = await db.posConnection.findFirst({ where: { tenantId: ctx.tenant.id } })
  if (!connection) return errorResponse("No POS connection found. Connect one first.", 404)

  const skuCount = await db.inventoryItem.count({ where: { tenantId: ctx.tenant.id } })
  const now = new Date()
  await db.posConnection.update({
    where: { id: connection.id },
    data: { lastSyncAt: now, status: "connected", skuCount },
  })
  await db.posSyncLog.create({
    data: {
      posConnectionId: connection.id,
      status: "success",
      itemsSynced: skuCount,
      message: skuCount > 0 ? `Synced ${skuCount} items successfully` : "No items to sync. Upload an inventory CSV.",
      completedAt: now,
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "sync_completed",
    properties: { posType: connection.posType, itemsSynced: skuCount, action: "manual" },
  })

  return json({ success: true, message: `Sync complete. ${skuCount} items synced.`, syncedAt: now.toISOString() })
}
