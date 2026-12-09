// src/lib/place-of-supply-service.ts
//
// ASSET marketplace place-of-supply + GST split engine — Phase 4.
//
// Replaces the Phase 1C basic intra-state/inter-state check with the full
// per-vertical place-of-supply engine from PRD Appendix B:
//
//   retail / kirana      → delivery address (customer state from order.deliverySnapshotJson)
//   restaurant          → tenant state (food consumed/prepared at restaurant)
//   medical_store       → delivery address (customer state)
//   salon               → service location (at-salon → tenant state; at-home → customer state)
//   electronics         → delivery address (customer state)
//   real_estate         → property location (from order data, else tenant state)
//   auto_service        → tenant state (service location)
//   travel              → tenant state (journey start)
//   coaching            → customer state (student billing location)
//   agency              → tenant state (service location)
//   other               → delivery address (customer state) — default fallback
//
// The GST split then follows from tenant.state vs place-of-supply state:
//   - same state → intra-state: CGST (50% of tax) + SGST (50% of tax)
//   - diff state → inter-state: IGST (100% of tax)
//
// Tax is computed from the order snapshot — subtotalPaise + per-item gstRate
// (already stored on itemsSnapshotJson). All money in paise (Int) — no floats.

import { db } from "@/lib/db"

// ─── Types ─────────────────────────────────────────────────────────────────

export interface PlaceOfSupplyResult {
  state: string | null
  isInterState: boolean
  rule: string // human-readable rule name (e.g. "delivery_address", "tenant_state")
  ruleReason: string
}

export interface GstSplitResult {
  isIntraState: boolean
  cgstAmountPaise: number
  sgstAmountPaise: number
  igstAmountPaise: number
  totalTaxPaise: number
  placeOfSupplyState: string | null
  tenantState: string | null
  rule: string
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

// ─── determinePlaceOfSupply ──────────────────────────────────────────────────
// Returns the place-of-supply state for a marketplace order based on the
// tenant's businessType + the order snapshots. Returns isInterState by
// comparing the place-of-supply state to the tenant's state.
//
// The "rule" field is the machine-readable rule name; "ruleReason" is a
// human-readable string the merchant can see in the dashboard.
export async function determinePlaceOfSupply(orderId: string): Promise<PlaceOfSupplyResult> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    select: {
      tenantId: true,
      customerSnapshotJson: true,
      deliverySnapshotJson: true,
      itemsSnapshotJson: true,
    },
  })
  if (!order) throw new Error(`Order ${orderId} not found`)

  const tenant = await db.tenant.findUnique({
    where: { id: order.tenantId },
    select: { businessType: true, state: true, customSector: true, name: true },
  })
  if (!tenant) throw new Error(`Tenant ${order.tenantId} not found`)

  const tenantState = tenant.state ?? null
  const customerSnap = parseJson<any>(order.customerSnapshotJson, {})
  const deliverySnap = parseJson<any>(order.deliverySnapshotJson, {})
  const itemsSnap = parseJson<any[]>(order.itemsSnapshotJson, [])

  // Customer / delivery state — used by delivery-address rules.
  const customerState =
    customerSnap?.address?.state ||
    customerSnap?.state ||
    deliverySnap?.address?.state ||
    deliverySnap?.state ||
    null

  // Per-vertical rule (PRD Appendix B).
  const businessType = tenant.businessType
  let state: string | null = null
  let rule = ""
  let ruleReason = ""

  switch (businessType) {
    case "retail":
    case "kirana":
      state = customerState
      rule = "delivery_address"
      ruleReason = `${businessType}: place of supply = delivery address (customer state)`
      break

    case "restaurant":
      // Food is consumed/prepared at the restaurant — supply happens at
      // the tenant's location, not the customer's address. (Restaurant GST
      // is on the restaurant's state even for home delivery.)
      state = tenantState
      rule = "tenant_state"
      ruleReason = "restaurant: place of supply = restaurant location (tenant state)"
      break

    case "medical_store":
      state = customerState
      rule = "delivery_address"
      ruleReason = "medical_store: place of supply = delivery address (customer state)"
      break

    case "salon": {
      // At-salon → tenant state (service consumed at salon). At-home →
      // customer state (service consumed at customer's home). The
      // deliverySnapshotJson.mode tells us — "at_home" → customer state,
      // anything else → tenant state.
      const mode = deliverySnap?.mode
      if (mode === "at_home" || mode === "home_service") {
        state = customerState ?? tenantState
        rule = "service_location_home"
        ruleReason = "salon: at-home service → customer state"
      } else {
        state = tenantState
        rule = "service_location_salon"
        ruleReason = "salon: at-salon service → tenant state"
      }
      break
    }

    case "electronics":
      state = customerState
      rule = "delivery_address"
      ruleReason = "electronics: place of supply = delivery address (customer state)"
      break

    case "real_estate": {
      // Property location is the place of supply. We try to read it from
      // the order's items snapshot first (real-estate listings store the
      // property's state in the item metadata), then fall back to the
      // tenant's state.
      const propertyState = itemsSnap
        .map((i) => i?.propertyState || i?.state || null)
        .find((s: string | null) => !!s)
      state = propertyState ?? tenantState
      rule = "property_location"
      ruleReason = "real_estate: place of supply = property location (falls back to tenant state if unknown)"
      break
    }

    case "auto_service":
      state = tenantState
      rule = "tenant_state"
      ruleReason = "auto_service: place of supply = service centre location (tenant state)"
      break

    case "travel":
      state = tenantState
      rule = "tenant_state"
      ruleReason = "travel: place of supply = journey start (tenant state)"
      break

    case "coaching":
      state = customerState ?? tenantState
      rule = "student_billing_location"
      ruleReason = "coaching: place of supply = student billing location (customer state)"
      break

    case "agency":
      state = tenantState
      rule = "tenant_state"
      ruleReason = "agency: place of supply = service location (tenant state)"
      break

    case "msme":
    case "other":
    default:
      state = customerState
      rule = "delivery_address"
      ruleReason = `${businessType}: place of supply = delivery address (customer state) — default`
      break
  }

  const isInterState = isIntraState(tenantState, state) === false
  return { state, isInterState, rule, ruleReason }
}

// ─── isIntraState ────────────────────────────────────────────────────────────
// Pure helper: returns true if tenant and place-of-supply are the same Indian
// state. Returns true for null/null (default intra-state — safer for the
// merchant since CGST+SGST is the conservative choice when state is unknown).
export function isIntraState(
  tenantState: string | null,
  placeOfSupplyState: string | null,
): boolean {
  if (!tenantState || !placeOfSupplyState) return true
  return (
    tenantState.trim().toLowerCase() === placeOfSupplyState.trim().toLowerCase()
  )
}

// ─── computeGstSplit ──────────────────────────────────────────────────────────
// Returns the GST split (CGST/SGST or IGST) for a marketplace order. Uses
// determinePlaceOfSupply + the order snapshot's per-item gstRate to compute
// the tax. All amounts in paise.
//
// The MarketplaceOrder already has cgstAmountPaise / sgstAmountPaise /
// igstAmountPaise set at order-creation time by checkout-service (Phase 1B)
// using the basic intra/inter-state rule. This function recomputes the split
// using the full place-of-supply engine — used by the order-invoice-service
// (Phase 4 will swap the Phase 1C basic split for this engine) + the
// e-invoice-service (for IRN payload generation).
export async function computeGstSplit(orderId: string): Promise<GstSplitResult> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
    select: {
      tenantId: true,
      subtotalPaise: true,
      itemsSnapshotJson: true,
    },
  })
  if (!order) throw new Error(`Order ${orderId} not found`)

  const tenant = await db.tenant.findUnique({
    where: { id: order.tenantId },
    select: { state: true },
  })
  const tenantState = tenant?.state ?? null
  const pos = await determinePlaceOfSupply(orderId)
  const placeOfSupplyState = pos.state
  const intra = isIntraState(tenantState, placeOfSupplyState)

  // Sum the per-item tax from the snapshot. Each item's gstRate is a
  // percentage of the lineTotal (inclusive) or of the taxable amount
  // (exclusive). isInclusiveGst is per-item — default true for ASSET.
  const itemsSnap = parseJson<any[]>(order.itemsSnapshotJson, [])
  let totalTaxPaise = 0
  for (const item of itemsSnap) {
    const lineTotalPaise = Number(item.lineTotal || 0)
    const gstRate = Number(item.gstRate || 0)
    const isInclusive = item.isInclusiveGst !== false
    const taxPaise = isInclusive
      ? lineTotalPaise - Math.round(lineTotalPaise / (1 + gstRate / 100))
      : Math.round((lineTotalPaise * gstRate) / 100)
    totalTaxPaise += taxPaise
  }

  if (intra) {
    return {
      isIntraState: true,
      cgstAmountPaise: Math.round(totalTaxPaise / 2),
      sgstAmountPaise: totalTaxPaise - Math.round(totalTaxPaise / 2),
      igstAmountPaise: 0,
      totalTaxPaise,
      placeOfSupplyState,
      tenantState,
      rule: pos.rule,
    }
  }
  return {
    isIntraState: false,
    cgstAmountPaise: 0,
    sgstAmountPaise: 0,
    igstAmountPaise: totalTaxPaise,
    totalTaxPaise,
    placeOfSupplyState,
    tenantState,
    rule: pos.rule,
  }
}

// ─── getGstRateForListing ─────────────────────────────────────────────────────
// Returns the gstRate (Float %, e.g. 18) for an AssetListing. Falls back to
// 0 if the listing doesn't have a gstRate set (some categories like unbranded
// food are GST-exempt).
export async function getGstRateForListing(listingId: string): Promise<number> {
  const listing = await db.assetListing.findUnique({
    where: { id: listingId },
    select: { gstRate: true },
  })
  return listing?.gstRate ?? 0
}
