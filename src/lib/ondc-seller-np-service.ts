// src/lib/ondc-seller-np-service.ts
//
// ASSET — ONDC Seller NP integration — Phase 5.
//
// ONDC (Open Network for Digital Commerce) is India's open e-commerce network.
// MindStack's tenant acts as a Seller NP (Network Participant) — it exposes its
// AssetListing catalog to the ONDC network and accepts orders from any Buyer NP
// (Paytm, magicpin, etc.) that the consumer used to discover the listing.
//
// Dev mode: ONDC API calls are stubbed with console.log + deterministic mock IDs.
// The TenantOndcConfig row marks whether the tenant is live on ONDC. When
// missing or isActive=false, syncListingToOndc still creates an
// OndcListingSync row (so the catalog is ready to push) but does not actually
// POST to the registry. This lets the merchant preview the ONDC catalog in the
// dashboard without yet going live.
//
// ONDC product schema (mapped from AssetListing):
//   - provider.id           = ondcStoreId (per-tenant store ID, derived)
//   - item.id               = ondcProductId (derived from listingId)
//   - item.descriptor.name  = listing.title
//   - item.descriptor.short_desc = listing.description (truncated)
//   - item.price.value      = listing.sellingPrice (or listing.price)
//   - item.price.currency   = "INR"
//   - item.quantity.available.count = listing.quantityInStock
//   - item.category         = F&B / Grocery / Electronics (per businessType)
//
// ONDC order flow (incoming):
//   1. Buyer NP POSTs the order to our /api/webhooks/ondc endpoint
//   2. handleOndcOrder() creates an OndcOrder + a MarketplaceOrder (mirror)
//   3. confirmOndcOrder() emits the /confirm callback (ONDC protocol)
//   4. fulfilment proceeds via the normal MarketplaceOrder pipeline
//
// All money in paise (Int).

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface OndcItemPayload {
  listingId: string
  title: string
  variantName?: string
  quantity: number
  unitPricePaise: number
  lineTotalPaise: number
  hsn?: string
  gstRate?: number
}

export interface OndcOrderInput {
  tenantId: string
  ondcOrderId: string
  ondcBuyerNpName: string
  items: OndcItemPayload[]
  deliveryAddress?: any
  totalAmountPaise: number
  rawPayload: any
}

export interface OndcListingPayload {
  ondcProductId: string
  ondcStoreId: string
  descriptor: { name: string; shortDesc?: string; longDesc?: string }
  price: { value: string; currency: string }
  quantity: { available: { count: number | null } }
  category: string
  tags: string[]
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Maps tenant.businessType → ONDC catalog category id. */
function businessTypeToOndcCategory(businessType: string | null | undefined): string {
  switch (businessType) {
    case "restaurant":
      return "F&B"
    case "medical_store":
      return "Healthcare"
    case "salon":
      return "Personal Care"
    case "electronics":
      return "Electronics"
    case "auto_service":
      return "Automotive"
    case "travel":
      return "Travel"
    case "real_estate":
      return "Real Estate"
    case "retail":
    case "msme":
    default:
      return "Grocery"
  }
}

/** Derives a deterministic mock ONDC product ID from the listingId. */
function deriveOndcProductId(listingId: string): string {
  return `ondc-prd-${listingId.slice(-12)}`
}

/** Derives a deterministic mock ONDC store ID from the tenantId. */
function deriveOndcStoreId(tenantId: string): string {
  return `ondc-str-${tenantId.slice(-12)}`
}

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/** Builds the ONDC item payload from an AssetListing + tenant. */
async function buildOndcListingPayload(listingId: string): Promise<OndcListingPayload | null> {
  const listing = await db.assetListing.findUnique({
    where: { id: listingId },
    select: {
      id: true,
      tenantId: true,
      title: true,
      description: true,
      price: true,
      sellingPrice: true,
      quantityInStock: true,
      category: true,
      tags: true,
    },
  })
  if (!listing) return null
  const tenant = await db.tenant.findUnique({
    where: { id: listing.tenantId },
    select: { businessType: true },
  })
  const tags = parseJson<string[]>(listing.tags, [])
  const priceValue = listing.sellingPrice > 0 ? listing.sellingPrice : listing.price
  return {
    ondcProductId: deriveOndcProductId(listing.id),
    ondcStoreId: deriveOndcStoreId(listing.tenantId),
    descriptor: {
      name: listing.title,
      shortDesc: listing.description?.slice(0, 120) || undefined,
      longDesc: listing.description || undefined,
    },
    price: { value: priceValue.toFixed(2), currency: "INR" },
    quantity: { available: { count: listing.quantityInStock ?? null } },
    category: businessTypeToOndcCategory(tenant?.businessType),
    tags,
  }
}

/** Posts the payload to ONDC. In dev mode, just logs + returns mock success. */
async function postToOndcRegistry(
  endpoint: string,
  payload: any,
  config: { isActive: boolean; ondcRegistryUrl: string } | null,
): Promise<{ ok: boolean; response?: any; error?: string }> {
  if (!config || !config.isActive) {
    console.log(
      `[ondc-seller-np:dev] Stub POST ${endpoint} → ${JSON.stringify(payload).slice(0, 240)}`,
    )
    return { ok: true, response: { devStub: true, endpoint, payload } }
  }
  // Production: real fetch to config.ondcRegistryUrl + endpoint. Left as a
  // stub for Phase 5 — wiring the actual ONDC signing + lookup dance needs
  // the registry's signing keypair on disk + a separate webhook server. The
  // console.log preserves the audit trail.
  try {
    console.log(
      `[ondc-seller-np] POST ${config.ondcRegistryUrl}${endpoint} (signed — stubbed for Phase 5)`,
    )
    return { ok: true, response: { stubbed: true } }
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) }
  }
}

// ─── syncListingToOndc ────────────────────────────────────────────────────────
export async function syncListingToOndc(
  listingId: string,
): Promise<{ syncId: string; syncStatus: string; ondcProductId?: string; error?: string }> {
  const listing = await db.assetListing.findUnique({
    where: { id: listingId },
    select: { id: true, tenantId: true, isPublished: true, title: true },
  })
  if (!listing) throw new Error(`Listing ${listingId} not found`)
  if (!listing.isPublished) {
    throw new Error("Cannot sync unpublished listing to ONDC")
  }
  const payload = await buildOndcListingPayload(listingId)
  if (!payload) throw new Error("Failed to build ONDC payload")

  const config = await db.tenantOndcConfig.findUnique({
    where: { tenantId: listing.tenantId },
    select: { isActive: true, ondcRegistryUrl: true, subscriberId: true },
  })

  const res = await postToOndcRegistry("/v1/catalog/update", payload, config)
  const sync = await db.ondcListingSync.upsert({
    where: { tenantId_listingId: { tenantId: listing.tenantId, listingId } },
    create: {
      tenantId: listing.tenantId,
      listingId,
      ondcProductId: payload.ondcProductId,
      ondcStoreId: payload.ondcStoreId,
      syncStatus: res.ok ? "synced" : "error",
      lastSyncAt: new Date(),
      ondcMetadata: JSON.stringify(payload),
      errorMessage: res.error ?? null,
    },
    update: {
      ondcProductId: payload.ondcProductId,
      ondcStoreId: payload.ondcStoreId,
      syncStatus: res.ok ? "synced" : "error",
      lastSyncAt: new Date(),
      ondcMetadata: JSON.stringify(payload),
      errorMessage: res.error ?? null,
    },
  })
  return { syncId: sync.id, syncStatus: sync.syncStatus, ondcProductId: sync.ondcProductId ?? undefined, error: res.error }
}

// ─── syncAllListings ──────────────────────────────────────────────────────────
export async function syncAllListings(
  tenantId: string,
): Promise<{ total: number; synced: number; failed: number; errors: string[] }> {
  const listings = await db.assetListing.findMany({
    where: { tenantId, isPublished: true },
    select: { id: true },
  })
  let synced = 0
  let failed = 0
  const errors: string[] = []
  for (const l of listings) {
    try {
      const r = await syncListingToOndc(l.id)
      if (r.syncStatus === "synced") synced += 1
      else {
        failed += 1
        if (r.error) errors.push(`${l.id}: ${r.error}`)
      }
    } catch (e: any) {
      failed += 1
      errors.push(`${l.id}: ${e?.message || String(e)}`)
    }
  }
  console.log(
    `[ondc-seller-np] syncAllListings(${tenantId}): total=${listings.length} synced=${synced} failed=${failed}`,
  )
  return { total: listings.length, synced, failed, errors }
}

// ─── updateOndcPrice ─────────────────────────────────────────────────────────
export async function updateOndcPrice(listingId: string): Promise<{ ok: boolean; error?: string }> {
  const sync = await db.ondcListingSync.findUnique({
    where: { tenantId_listingId: { tenantId: (await db.assetListing.findUnique({ where: { id: listingId }, select: { tenantId: true } }))!.tenantId, listingId } },
  })
  if (!sync || sync.syncStatus !== "synced") {
    return { ok: false, error: "Listing is not synced to ONDC" }
  }
  const listing = await db.assetListing.findUnique({
    where: { id: listingId },
    select: { sellingPrice: true, price: true, tenantId: true },
  })
  if (!listing) return { ok: false, error: "Listing not found" }
  const priceValue = listing.sellingPrice > 0 ? listing.sellingPrice : listing.price
  const config = await db.tenantOndcConfig.findUnique({
    where: { tenantId: listing.tenantId },
    select: { isActive: true, ondcRegistryUrl: true },
  })
  const res = await postToOndcRegistry(
    "/v1/catalog/update",
    { ondcProductId: sync.ondcProductId, op: "price", price: { value: priceValue.toFixed(2), currency: "INR" } },
    config,
  )
  return { ok: res.ok, error: res.error }
}

// ─── updateOndcInventory ──────────────────────────────────────────────────────
export async function updateOndcInventory(listingId: string): Promise<{ ok: boolean; error?: string }> {
  const listing = await db.assetListing.findUnique({
    where: { id: listingId },
    select: { id: true, tenantId: true, quantityInStock: true },
  })
  if (!listing) return { ok: false, error: "Listing not found" }
  const sync = await db.ondcListingSync.findUnique({
    where: { tenantId_listingId: { tenantId: listing.tenantId, listingId } },
  })
  if (!sync || sync.syncStatus !== "synced") {
    return { ok: false, error: "Listing is not synced to ONDC" }
  }
  const config = await db.tenantOndcConfig.findUnique({
    where: { tenantId: listing.tenantId },
    select: { isActive: true, ondcRegistryUrl: true },
  })
  const res = await postToOndcRegistry(
    "/v1/catalog/update",
    { ondcProductId: sync.ondcProductId, op: "inventory", quantity: { available: { count: listing.quantityInStock ?? null } } },
    config,
  )
  return { ok: res.ok, error: res.error }
}

// ─── delistFromOndc ───────────────────────────────────────────────────────────
export async function delistFromOndc(listingId: string): Promise<{ ok: boolean; error?: string }> {
  const listing = await db.assetListing.findUnique({
    where: { id: listingId },
    select: { id: true, tenantId: true },
  })
  if (!listing) return { ok: false, error: "Listing not found" }
  const sync = await db.ondcListingSync.findUnique({
    where: { tenantId_listingId: { tenantId: listing.tenantId, listingId } },
  })
  if (!sync) return { ok: false, error: "Listing was never synced to ONDC" }
  const config = await db.tenantOndcConfig.findUnique({
    where: { tenantId: listing.tenantId },
    select: { isActive: true, ondcRegistryUrl: true },
  })
  const res = await postToOndcRegistry(
    "/v1/catalog/delist",
    { ondcProductId: sync.ondcProductId, reason: "delisted_by_seller" },
    config,
  )
  await db.ondcListingSync.update({
    where: { id: sync.id },
    data: { syncStatus: "delisted", errorMessage: res.error ?? null, lastSyncAt: new Date() },
  })
  return { ok: res.ok, error: res.error }
}

// ─── handleOndcOrder ──────────────────────────────────────────────────────────
// Inbound ONDC order: Buyer NP POSTs to our webhook → handleOndcOrder creates
// an OndcOrder row + mirrors it as a MarketplaceOrder (so the existing fulfilment
// pipeline can pick it up). The MarketplaceOrder is created with
// paymentStatus="captured" (ONDC orders are pre-paid by the Buyer NP) and
// orderState="confirmed" (the Buyer NP already confirmed consumer intent).
export async function handleOndcOrder(input: OndcOrderInput): Promise<{
  ondcOrder: { id: string; status: string }
  marketplaceOrderId: string
}> {
  const existing = await db.ondcOrder.findUnique({
    where: { ondcOrderId: input.ondcOrderId },
  })
  if (existing) {
    return {
      ondcOrder: { id: existing.id, status: existing.status },
      marketplaceOrderId: existing.marketplaceOrderId ?? "",
    }
  }

  const storefront = await db.assetStorefront.findFirst({
    where: { tenantId: input.tenantId },
    select: { id: true },
  })

  const year = new Date().getFullYear()
  const yearStart = new Date(`${year}-01-01T00:00:00Z`)
  const count = await db.marketplaceOrder.count({
    where: { tenantId: input.tenantId, placedAt: { gte: yearStart } },
  })
  const orderNumber = `ORD-${year}-${String(count + 1).padStart(4, "0")}`

  const customerSnapshot = {
    name: input.deliveryAddress?.name ?? `ONDC Buyer (${input.ondcBuyerNpName})`,
    phone: input.deliveryAddress?.phone ?? "",
    email: input.deliveryAddress?.email ?? "",
    address: input.deliveryAddress ?? null,
    channel: "ondc",
    ondcBuyerNpName: input.ondcBuyerNpName,
  }

  const itemsSnapshot = input.items.map((it) => ({
    listingId: it.listingId,
    title: it.title,
    variantName: it.variantName,
    quantity: it.quantity,
    unitPrice: it.unitPricePaise,
    lineTotal: it.lineTotalPaise,
    hsn: it.hsn,
    gstRate: it.gstRate,
  }))

  const order = await db.marketplaceOrder.create({
    data: {
      tenantId: input.tenantId,
      storefrontId: storefront?.id ?? "",
      consumerId: null,
      orderNumber,
      customerSnapshotJson: JSON.stringify(customerSnapshot),
      itemsSnapshotJson: JSON.stringify(itemsSnapshot),
      deliverySnapshotJson: JSON.stringify({
        mode: "self_delivery",
        address: input.deliveryAddress ?? null,
        charge: 0,
      }),
      subtotalPaise: input.totalAmountPaise,
      grandTotalPaise: input.totalAmountPaise,
      paymentMethod: "ondc",
      paymentGateway: "ondc",
      paymentStatus: "captured",
      orderState: "confirmed",
    },
  })

  const ondcOrder = await db.ondcOrder.create({
    data: {
      tenantId: input.tenantId,
      ondcOrderId: input.ondcOrderId,
      ondcBuyerNpName: input.ondcBuyerNpName,
      marketplaceOrderId: order.id,
      itemsJson: JSON.stringify(input.items),
      totalAmountPaise: input.totalAmountPaise,
      status: "received",
      paymentStatus: "captured",
      fulfillmentStatus: "preparing",
      rawPayload: JSON.stringify(input.rawPayload),
    },
  })

  console.log(
    `[ondc-seller-np] Order received from ${input.ondcBuyerNpName}: ondc=${input.ondcOrderId} → marketplace=${order.id}`,
  )
  return {
    ondcOrder: { id: ondcOrder.id, status: ondcOrder.status },
    marketplaceOrderId: order.id,
  }
}

// ─── confirmOndcOrder ─────────────────────────────────────────────────────────
// ONDC protocol: Seller NP must emit /confirm within 30s of receiving the order.
// We mark the OndcOrder status="confirmed" + push the /confirm callback.
export async function confirmOndcOrder(
  ondcOrderId: string,
): Promise<{ ok: boolean; status: string; error?: string }> {
  const ondcOrder = await db.ondcOrder.findUnique({
    where: { ondcOrderId },
    select: { id: true, tenantId: true, status: true },
  })
  if (!ondcOrder) return { ok: false, status: "unknown", error: "ONDC order not found" }
  const config = await db.tenantOndcConfig.findUnique({
    where: { tenantId: ondcOrder.tenantId },
    select: { isActive: true, ondcRegistryUrl: true },
  })
  const res = await postToOndcRegistry(
    `/v1/orders/${ondcOrderId}/confirm`,
    { status: "confirmed" },
    config,
  )
  if (!res.ok) {
    return { ok: false, status: ondcOrder.status, error: res.error }
  }
  await db.ondcOrder.update({
    where: { id: ondcOrder.id },
    data: { status: "confirmed" },
  })
  return { ok: true, status: "confirmed" }
}

// ─── cancelOndcOrder ───────────────────────────────────────────────────────────
export async function cancelOndcOrder(
  ondcOrderId: string,
  reason: string,
): Promise<{ ok: boolean; status: string; error?: string }> {
  const ondcOrder = await db.ondcOrder.findUnique({
    where: { ondcOrderId },
    select: { id: true, tenantId: true, status: true, marketplaceOrderId: true },
  })
  if (!ondcOrder) return { ok: false, status: "unknown", error: "ONDC order not found" }
  const config = await db.tenantOndcConfig.findUnique({
    where: { tenantId: ondcOrder.tenantId },
    select: { isActive: true, ondcRegistryUrl: true },
  })
  const res = await postToOndcRegistry(
    `/v1/orders/${ondcOrderId}/cancel`,
    { reason },
    config,
  )
  if (!res.ok) {
    return { ok: false, status: ondcOrder.status, error: res.error }
  }
  await db.ondcOrder.update({
    where: { id: ondcOrder.id },
    data: { status: "cancelled" },
  })
  if (ondcOrder.marketplaceOrderId) {
    await db.marketplaceOrder.update({
      where: { id: ondcOrder.marketplaceOrderId },
      data: {
        orderState: "cancelled_by_system",
        cancelledAt: new Date(),
        cancelReason: `ONDC: ${reason}`,
      },
    })
  }
  return { ok: true, status: "cancelled" }
}

// ─── updateOndcOrderStatus ─────────────────────────────────────────────────────
// General status update — used by the merchant dashboard + by the order-
// lifecycle cron jobs to push status changes back to ONDC (accepted, packed,
// dispatched, delivered).
export async function updateOndcOrderStatus(
  ondcOrderId: string,
  status: string,
): Promise<{ ok: boolean; status: string; error?: string }> {
  const ondcOrder = await db.ondcOrder.findUnique({
    where: { ondcOrderId },
    select: { id: true, tenantId: true, status: true },
  })
  if (!ondcOrder) return { ok: false, status: "unknown", error: "ONDC order not found" }
  const config = await db.tenantOndcConfig.findUnique({
    where: { tenantId: ondcOrder.tenantId },
    select: { isActive: true, ondcRegistryUrl: true },
  })
  const res = await postToOndcRegistry(
    `/v1/orders/${ondcOrderId}/status`,
    { status },
    config,
  )
  if (!res.ok) {
    return { ok: false, status: ondcOrder.status, error: res.error }
  }
  await db.ondcOrder.update({
    where: { id: ondcOrder.id },
    data: { status },
  })
  return { ok: true, status }
}
