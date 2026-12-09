import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, getPlanConfig, logEvent } from "@/lib/api-helpers"
import { syncPetpooja, type PosConnectionConfig } from "@/lib/pos-connectors"

// ─── POST /api/v1/pos/petpooja ─────────────────────────────────────────────
// Syncs a restaurant menu from Petpooja. In production this calls Petpooja's
// REST API (`GET /apis/v1/menu`); here it accepts an inline JSON array OR falls
// back to a realistic Petpooja menu fixture. Items are upserted into
// `RestMenuItem` (not `InventoryItem`) so the RAG chatbot answers menu + sold-out
// queries for restaurant tenants.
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
    format: body.format ?? "json",
    apiUrl: body.apiUrl,
    apiKey: body.apiKey,
    outletId: body.outletId,
  }
  const syncIntervalMinutes = body.syncIntervalMinutes ?? 5

  // Upsert PosConnection
  const existing = await db.posConnection.findFirst({ where: { tenantId: ctx.tenant.id, posType: "petpooja" } })
  const connection = existing
    ? await db.posConnection.update({
        where: { id: existing.id },
        data: {
          posType: "petpooja",
          syncIntervalMinutes,
          config: JSON.stringify(config),
          status: "syncing",
        },
      })
    : await db.posConnection.create({
        data: {
          tenantId: ctx.tenant.id,
          posType: "petpooja",
          syncIntervalMinutes,
          config: JSON.stringify(config),
          status: "syncing",
        },
      })

  const syncLog = await db.posSyncLog.create({
    data: { posConnectionId: connection.id, status: "success", startedAt: new Date() },
  })

  // Run sync
  const result = syncPetpooja(config)

  // Upsert items into RestMenuItem — match by tenantId + name (restaurant menu items)
  const upserts = result.items.map((item) =>
    (async () => {
      const existingItem = await db.restMenuItem.findFirst({
        where: { tenantId: ctx.tenant.id, name: item.name },
      })
      const payload = {
        name: item.name,
        category: item.category,
        description: item.description ?? null,
        price: item.unitPrice,
        isVeg: item.isVeg ?? true,
        isJain: item.isJain ?? false,
        isSpicy: item.isSpicy ?? false,
        isAvailable: item.isAvailable,
        prepTime: item.prepTime ?? 15,
        imageId: item.skuId, // store the Petpooja item_id for stable reference
      }
      if (existingItem) {
        await db.restMenuItem.update({ where: { id: existingItem.id }, data: payload })
        return "updated" as const
      }
      await db.restMenuItem.create({ data: { tenantId: ctx.tenant.id, ...payload } })
      return "created" as const
    })(),
  )
  const outcomes = await Promise.allSettled(upserts)
  const created = outcomes.filter((o) => o.status === "fulfilled" && o.value === "created").length
  const updated = outcomes.filter((o) => o.status === "fulfilled" && o.value === "updated").length
  const failed = outcomes.filter((o) => o.status === "rejected").length

  const now = new Date()
  const skuCount = await db.restMenuItem.count({ where: { tenantId: ctx.tenant.id } })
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
      posType: "petpooja",
      source: result.source,
      rawCount: result.rawCount,
      itemsSynced: result.items.length,
      created,
      updated,
      failed,
      action: "petpooja-route",
    },
  })

  return json({
    success: true,
    posType: "petpooja",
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
