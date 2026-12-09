import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, getPlanConfig, logEvent } from "@/lib/api-helpers"
import { syncMarg, type PosConnectionConfig } from "@/lib/pos-connectors"

// ─── POST /api/v1/pos/marg ─────────────────────────────────────────────────
// Syncs inventory from Marg ERP (pharmacy / FMCG). In production this calls
// Marg's API or watches a CSV export folder; here it accepts an inline CSV OR
// falls back to a realistic Marg pharmacy fixture (with batch + expiry + HSN).
// Items are upserted into `InventoryItem` so the chatbot can answer "is Crocin
// 500mg in stock?" / "when does Augmentin 625 expire?" queries via RAG.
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
  const syncIntervalMinutes = body.syncIntervalMinutes ?? 30

  const existing = await db.posConnection.findFirst({ where: { tenantId: ctx.tenant.id, posType: "marg" } })
  const connection = existing
    ? await db.posConnection.update({
        where: { id: existing.id },
        data: {
          posType: "marg",
          syncIntervalMinutes,
          config: JSON.stringify(config),
          status: "syncing",
        },
      })
    : await db.posConnection.create({
        data: {
          tenantId: ctx.tenant.id,
          posType: "marg",
          syncIntervalMinutes,
          config: JSON.stringify(config),
          status: "syncing",
        },
      })

  const syncLog = await db.posSyncLog.create({
    data: { posConnectionId: connection.id, status: "success", startedAt: new Date() },
  })

  const result = syncMarg(config)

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
            lowStockThreshold: item.lowStockThreshold ?? 10,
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
          lowStockThreshold: item.lowStockThreshold ?? 10,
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
      posType: "marg",
      source: result.source,
      rawCount: result.rawCount,
      itemsSynced: result.items.length,
      created,
      updated,
      failed,
      action: "marg-route",
    },
  })

  return json({
    success: true,
    posType: "marg",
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
