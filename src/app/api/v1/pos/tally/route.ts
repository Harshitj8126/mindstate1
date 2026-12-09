import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, getPlanConfig, logEvent } from "@/lib/api-helpers"
import { syncTally, type PosConnectionConfig } from "@/lib/pos-connectors"

// ─── POST /api/v1/pos/tally ────────────────────────────────────────────────
// Triggers a Tally sync. In production this would call the Tally XML API over
// HTTP/ODBC; here it accepts an inline CSV export OR falls back to the canned
// Tally fixture (TallyPrime stock items export shape).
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
    companyName: body.companyName,
  }
  const syncIntervalMinutes = body.syncIntervalMinutes ?? 15

  // Upsert PosConnection (one per tenant per posType)
  const existing = await db.posConnection.findFirst({ where: { tenantId: ctx.tenant.id, posType: "tally" } })
  const connection = existing
    ? await db.posConnection.update({
        where: { id: existing.id },
        data: {
          posType: "tally",
          syncIntervalMinutes,
          config: JSON.stringify(config),
          status: "syncing",
        },
      })
    : await db.posConnection.create({
        data: {
          tenantId: ctx.tenant.id,
          posType: "tally",
          syncIntervalMinutes,
          config: JSON.stringify(config),
          status: "syncing",
        },
      })

  const syncLog = await db.posSyncLog.create({
    data: { posConnectionId: connection.id, status: "success", startedAt: new Date() },
  })

  // Run sync
  const result = syncTally(config)

  // Upsert items into InventoryItem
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
      posType: "tally",
      source: result.source,
      rawCount: result.rawCount,
      itemsSynced: result.items.length,
      created,
      updated,
      failed,
      action: "tally-route",
    },
  })

  return json({
    success: true,
    posType: "tally",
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
