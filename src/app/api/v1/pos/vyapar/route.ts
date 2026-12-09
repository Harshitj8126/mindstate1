import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, getPlanConfig, logEvent } from "@/lib/api-helpers"
import { syncVyapar, type PosConnectionConfig } from "@/lib/pos-connectors"

// ─── POST /api/v1/pos/vyapar ───────────────────────────────────────────────
// Syncs inventory from Vyapar. In production this calls Vyapar's OAuth 2.0 REST
// API; here it accepts an inline CSV export OR falls back to a realistic Vyapar
// stock-summary fixture. Items are upserted into `InventoryItem`.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const plan = getPlanConfig(ctx.tenant.planTier)
  if (plan.maxPosConnections === 0) {
    return errorResponse(
      `Your ${plan.name} plan does not include POS sync. Upgrade to Professional or higher.`,
      403,
    )
  }

  const body = await req.json().catch(() => ({})) as PosConnectionConfig & {
    syncIntervalMinutes?: number
  }
  const config: PosConnectionConfig = {
    simulated: body.simulated ?? true,
    data: body.data,
    format: body.format,
    apiUrl: body.apiUrl,
    apiKey: body.apiKey,
    token: body.token,
  }
  const syncIntervalMinutes = body.syncIntervalMinutes ?? 5

  const existing = await db.posConnection.findFirst({ where: { tenantId: ctx.tenant.id, posType: "vyapar" } })
  const connection = existing
    ? await db.posConnection.update({
        where: { id: existing.id },
        data: {
          posType: "vyapar",
          syncIntervalMinutes,
          config: JSON.stringify(config),
          status: "syncing",
        },
      })
    : await db.posConnection.create({
        data: {
          tenantId: ctx.tenant.id,
          posType: "vyapar",
          syncIntervalMinutes,
          config: JSON.stringify(config),
          status: "syncing",
        },
      })

  const syncLog = await db.posSyncLog.create({
    data: { posConnectionId: connection.id, status: "success", startedAt: new Date() },
  })

  const result = syncVyapar(config)

  const upserts = result.items.map((item) =>
    (async () => {
      const existingItem = await db.inventoryItem.findFirst({
        where: { tenantId: ctx.tenant.id, skuId: item.skuId },
      })
      if (existingItem) {
        await db.inventoryItem.update({
          where: { id: existingItem.id },
          data: {
            name: item.name,
            category: item.category,
            description: item.description ?? null,
            unitPrice: item.unitPrice,
            quantityInStock: item.quantityInStock,
            unitOfMeasure: item.unitOfMeasure,
            isAvailable: item.isAvailable,
            lowStockThreshold: item.lowStockThreshold ?? 5,
            lastSyncedAt: new Date(),
          },
        })
        return "updated" as const
      }
      await db.inventoryItem.create({
        data: {
          tenantId: ctx.tenant.id,
          skuId: item.skuId,
          name: item.name,
          category: item.category,
          description: item.description ?? null,
          unitPrice: item.unitPrice,
          quantityInStock: item.quantityInStock,
          unitOfMeasure: item.unitOfMeasure,
          isAvailable: item.isAvailable,
          lowStockThreshold: item.lowStockThreshold ?? 5,
          lastSyncedAt: new Date(),
        },
      })
      return "created" as const
    })(),
  )
  const outcomes = await Promise.allSettled(upserts)
  const created = outcomes.filter((o) => o.status === "fulfilled" && o.value === "created").length
  const updated = outcomes.filter((o) => o.status === "fulfilled" && o.value === "updated").length
  const failed = outcomes.filter((o) => o.status === "rejected").length

  const now = new Date()
  const skuCount = await db.inventoryItem.count({ where: { tenantId: ctx.tenant.id } })
  await db.posConnection.update({
    where: { id: connection.id },
    data: { lastSyncAt: now, status: "connected", skuCount },
  })
  await db.posSyncLog.update({
    where: { id: syncLog.id },
    data: {
      status: failed === 0 && result.items.length > 0 ? "success" : failed === outcomes.length ? "error" : "partial",
      itemsSynced: result.items.length,
      message: `${result.message} (${created} created, ${updated} updated${failed ? `, ${failed} failed` : ""})`,
      completedAt: now,
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "sync_completed",
    properties: {
      posType: "vyapar",
      source: result.source,
      rawCount: result.rawCount,
      itemsSynced: result.items.length,
      created,
      updated,
      failed,
      action: "vyapar-route",
    },
  })

  return json({
    success: true,
    posType: "vyapar",
    source: result.source,
    rawCount: result.rawCount,
    itemsSynced: result.items.length,
    created,
    updated,
    failed,
    skuCount,
    syncLogId: syncLog.id,
    syncAt: now.toISOString(),
    errors: result.errors,
    message: result.message,
  })
}
