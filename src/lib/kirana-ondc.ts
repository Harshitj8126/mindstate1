// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — ONDC integration [STUB — Phase 2/3 roadmap]
// ─────────────────────────────────────────────────────────────────────────────
// TODO: Implement ONDC (Open Network for Digital Commerce) integration so
// kirana stores can list products on the ONDC network and accept orders from
// any ONDC buyer app (Paytm, Meesho, etc.).
//
// ONDC protocol involves:
//   - Buyer / seller / gateway apps communicating via signed Beckn protocol
//     requests (search, select, init, confirm, status, cancel, update).
//   - Catalogue synchronisation: the seller publishes their InventoryItem
//     catalogue as a Beckn "items" array.
//   - Order lifecycle: search → select → init → confirm → status → (cancel).
//
// Once implemented, this module should:
//   1. Map InventoryItem → ONDC item schema.
//   2. Sign + publish catalogue to the ONDC gateway.
//   3. Handle inbound search/select/init/confirm callbacks.
//   4. Sync ONDC orders back into OrderEvent (channel="ondc").

import { db } from "@/lib/db"

export interface OndcProductSearchResult {
  status: "stub"
  message: string
  query: string
  estimatedProductCount: number
  roadmap: string
}

/**
 * STUB — ondcProductSearch is planned for Phase 3 of the kirana vertical.
 *
 * For now, returns a stub object indicating the feature is coming + a rough
 * product count so the UI can show "X products ready to publish to ONDC".
 */
export async function ondcProductSearch(
  tenantId: string,
  query: string
): Promise<OndcProductSearchResult> {
  const productCount = await db.inventoryItem.count({
    where: {
      tenantId,
      isActive: true,
      ...(query ? { name: { contains: query } } : {}),
    },
  })

  return {
    status: "stub",
    message:
      "ONDC integration is planned for Phase 3 of the kirana vertical. Once implemented, this will publish your catalogue to the ONDC network and let customers discover + order from your store via any ONDC buyer app (Paytm, Meesho, etc.).",
    query,
    estimatedProductCount: productCount,
    roadmap:
      "Phase 3 tasks: (1) map InventoryItem → ONDC item schema, (2) sign + publish catalogue, (3) handle inbound Beckn protocol callbacks, (4) sync ONDC orders into OrderEvent.",
  }
}

export interface PublishToOndcResult {
  status: "stub"
  message: string
  tenantId: string
  estimatedCatalogueSize: number
  roadmap: string
}

/**
 * STUB — publishToOndc is planned for Phase 3.
 */
export async function publishToOndc(tenantId: string): Promise<PublishToOndcResult> {
  const catalogueSize = await db.inventoryItem.count({
    where: { tenantId, isActive: true, quantityInStock: { gt: 0 } },
  })

  return {
    status: "stub",
    message:
      "ONDC catalogue publishing is planned for Phase 3. Once implemented, this will sign + push your active catalogue to the ONDC gateway.",
    tenantId,
    estimatedCatalogueSize: catalogueSize,
    roadmap:
      "Phase 3 tasks: (1) sign catalogue with ONDC subscriber credentials, (2) push to gateway, (3) handle refresh / deltas.",
  }
}
