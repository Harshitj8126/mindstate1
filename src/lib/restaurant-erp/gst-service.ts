// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Phase 3 — GST Service (channel-aware GST matrix).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §7.2 — the channel-aware GST matrix for restaurants in India.
// This is the highest-risk file in the Restaurant ERP build (per build prompt):
// the GST rate a restaurant charges depends on (a) the channel the order came
// in on, (b) whether the premises is a "specified premises" (hotel restaurant
// with room tariff ≥ ₹7,500/night), (c) whether it's outdoor catering, (d)
// whether the restaurant is under the composition scheme, (e) whether the
// order contains an alcohol portion.
//
// CRITICAL NON-DOUBLE-INVOICE RULE (PRD §7.2 + §9.2):
//   For aggregator orders (Zomato/Swiggy/Magicpin), the AGGREGATOR is the
//   deemed supplier under GST Sec 9(5) — they collect + remit GST on behalf
//   of the restaurant. The restaurant MUST NOT also issue a GST-charging
//   invoice for the same sale. Restaurant reports these in GSTR-1 Table 14(b)
//   (supplies made through e-commerce operator — TCS collected by operator).
//   This file computes gstRate=0 + gstAmount=0 for aggregator orders AND
//   validateOrderGst() defensively blocks any order where aggregatorGstIncl
//   is true AND gstAmount > 0.
//
// GST matrix (from PRD §7.2 table):
//   | Scenario                                       | GST Rate         | ITC           | Who invoices |
//   | Standalone (dine-in/takeaway/cloud-kitchen)    | 5% (2.5+2.5)    | Not available | Restaurant  |
//   | Specified premises (hotel, room ≥ ₹7,500/night)| 18% (9+9)        | Available     | Restaurant  |
//   | Outdoor catering                               | 18%              | Available     | Restaurant  |
//   | Composition scheme (< ₹1.5Cr turnover)         | 5% flat          | Not available | Restaurant  |
//   | Aggregator order                               | 0% (Sec 9(5))    | N/A           | Aggregator  |
//   | Alcohol portion                                | 0% (outside GST) | N/A           | Restaurant  |
//
// All functions take tenantId as the first argument for tenant isolation.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { isIntraState } from "@/lib/gst-config"
import type { OrderChannel } from "./order-service"

// ─── Types ───────────────────────────────────────────────────────────────────

/** Premises classification — drives the GST rate for non-aggregator orders. */
export type PremisesType =
  | "standalone" // standalone dine-in / takeaway / cloud-kitchen — 5%
  | "specified_premises" // hotel restaurant with room tariff ≥ ₹7,500/night — 18%
  | "outdoor_catering" // outdoor catering / event catering — 18%

/** Channel-aware GST input. The caller detects these flags from the tenant's
 *  gstConfigJson (detectPremisesType below) + the order's channel + the
 *  line items' alcohol content. */
export interface GstContext {
  /** Order channel — drives whether aggregator Sec 9(5) applies. */
  channel: OrderChannel
  /** Premises classification (default "standalone"). */
  premisesType: PremisesType
  /** Composition scheme (< ₹1.5Cr turnover) — 5% flat, no ITC, no alcohol. */
  isCompositionScheme: boolean
  /** Aggregator platform (only relevant when channel === "aggregator"). */
  aggregatorPlatform?: "zomato" | "swiggy" | "magicpin" | "own" | null
  /** Order contains an alcohol portion (taxed under state excise/VAT, NOT GST). */
  hasAlcohol: boolean
  /** Hotel restaurant inside a "specified premises" (room tariff ≥ ₹7,500/night). */
  isSpecifiedPremises: boolean
  /** Outdoor catering / event catering. */
  isOutdoorCatering: boolean
  /** Customer state — drives the intra/inter-state split (CGST/SGST vs IGST).
   *  When null, defaults to the tenant's state (B2C restaurant default). */
  customerState?: string | null
  /** Customer GSTIN — drives the intra/inter-state split for B2B sales. */
  customerGstin?: string | null
}

/** GST computation result. */
export interface GstResult {
  /** Effective GST rate applied (0 for aggregator orders + alcohol portions). */
  gstRate: number
  /** Total GST amount (sum of cgst + sgst + igst). */
  gstAmount: number
  /** CGST portion (intrastate only). */
  cgstAmount: number
  /** SGST portion (intrastate only). */
  sgstAmount: number
  /** IGST portion (interstate only). */
  igstAmount: number
  /** True if intra-state (CGST+SGST split applies), false if inter-state (IGST). */
  isIntrastate: boolean
  /** Who is responsible for issuing the GST-compliant customer invoice. */
  invoicedBy: "restaurant" | "aggregator"
  /** Optional warning surfaced to the POS operator / POS log. */
  warning?: string
}

/** Output of detectPremisesType — the GstContext defaults for a tenant. */
export interface TenantGstDefaults {
  premisesType: PremisesType
  isCompositionScheme: boolean
  isSpecifiedPremises: boolean
  isOutdoorCatering: boolean
  /** Raw parsed gstConfigJson (for the API to surface to the frontend). */
  raw: Record<string, unknown> | null
}

/** validateOrderGst result. */
export interface OrderGstValidation {
  valid: boolean
  error?: string
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function safeParseJson<T = Record<string, unknown>>(
  raw: string | null | undefined,
  fallback: T,
): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

// ─── detectPremisesType ───────────────────────────────────────────────────────
/** Reads tenant.gstConfigJson (parses JSON) to detect if the restaurant is in
 *  specified premises / outdoor catering / composition scheme. Returns the
 *  GstContext defaults the POS will use for every order on this tenant.
 *
 *  The expected shape of gstConfigJson (all optional — defaults are sane for a
 *  standalone regular restaurant):
 *    {
 *      "isSpecifiedPremises": false,        // hotel restaurant + room ≥ ₹7,500/night
 *      "isOutdoorCatering": false,          // outdoor / event catering
 *      "isCompositionScheme": false,        // < ₹1.5Cr turnover (regular → composition)
 *      "premisesType": "standalone",        // standalone | specified_premises | outdoor_catering
 *      "defaultGstRate": 5,                 // optional override
 *      "aggregatorCommissionPct": {          // per-platform commission % (for aggregator orders)
 *        "zomato": 25, "swiggy": 22, "magicpin": 18
 *      }
 *    }
 *
 *  The tenant.gstScheme field is the source of truth for the composition
 *  scheme flag — if gstScheme === "composition" we set isCompositionScheme=true
 *  regardless of gstConfigJson. */
export async function detectPremisesType(
  tenantId: string,
): Promise<TenantGstDefaults> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { gstScheme: true, gstConfigJson: true },
  })
  if (!tenant) {
    return {
      premisesType: "standalone",
      isCompositionScheme: false,
      isSpecifiedPremises: false,
      isOutdoorCatering: false,
      raw: null,
    }
  }

  const raw = safeParseJson<Record<string, unknown> | null>(
    tenant.gstConfigJson,
    null,
  )

  // Tenant.gstScheme is the source of truth for composition scheme.
  const isCompositionSchemeFromTenant = tenant.gstScheme === "composition"

  // gstConfigJson overrides (or补充) the above.
  const cfg = raw || {}
  const isSpecifiedPremises = Boolean(cfg.isSpecifiedPremises)
  const isOutdoorCatering = Boolean(cfg.isOutdoorCatering)
  const isCompositionScheme =
    isCompositionSchemeFromTenant || Boolean(cfg.isCompositionScheme)

  // Derive premisesType from the flags (specified_premises takes precedence
  // over outdoor_catering — they have the same GST rate anyway, but the label
  // matters for the invoice footer + ITC eligibility audit).
  let premisesType: PremisesType = "standalone"
  if (isSpecifiedPremises) premisesType = "specified_premises"
  else if (isOutdoorCatering) premisesType = "outdoor_catering"
  // Allow explicit override via gstConfigJson.premisesType
  const explicit = typeof cfg.premisesType === "string" ? cfg.premisesType : null
  if (
    explicit === "standalone" ||
    explicit === "specified_premises" ||
    explicit === "outdoor_catering"
  ) {
    premisesType = explicit as PremisesType
  }

  return {
    premisesType,
    isCompositionScheme,
    isSpecifiedPremises,
    isOutdoorCatering,
    raw,
  }
}

// ─── computeGst ──────────────────────────────────────────────────────────────
/** Channel-aware GST computation for a single order (or a single portion of an
 *  order — the caller can invoke this twice, once for the food portion with
 *  hasAlcohol=false and once for the alcohol portion with hasAlcohol=true).
 *
 *  Matrix (PRD §7.2):
 *    - Aggregator order (channel=aggregator): gstRate=0, invoicedBy="aggregator".
 *      Restaurant reports in GSTR-1 Table 14(b), does NOT issue a GST invoice.
 *    - Composition scheme: 5% flat (no ITC, no alcohol, no inter-state sales).
 *    - Specified premises (hotel restaurant, room tariff ≥ ₹7,500/night): 18%.
 *    - Outdoor catering: 18%.
 *    - Standalone (dine-in / takeaway / cloud-kitchen): 5%.
 *    - Alcohol portion: 0% (outside GST — state excise/VAT applies separately).
 *
 *  Intra/inter-state split:
 *    - Intrastate (supplier state == customer state): CGST + SGST (rate/2 each).
 *    - Interstate: IGST (full rate).
 *  Default for B2C restaurant sales is intrastate (customer state defaults to
 *  tenant state — restaurant place of supply for dine-in/takeaway).
 */
export async function computeGst(
  tenantId: string,
  taxableAmount: number,
  ctx: GstContext,
): Promise<GstResult> {
  // Fetch tenant GSTIN + state for intra/inter-state determination.
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { gstin: true, state: true },
  })
  const supplierGstin = tenant?.gstin ?? null
  const supplierState = tenant?.state ?? null
  const customerState = ctx.customerState ?? null
  const customerGstin = ctx.customerGstin ?? null
  const isIntrastate = isIntraState(
    supplierGstin,
    supplierState,
    customerGstin,
    customerState,
  )

  // ── Aggregator orders (Sec 9(5)) — non-double-invoice ────────────────────
  if (ctx.channel === "aggregator") {
    return {
      gstRate: 0,
      gstAmount: 0,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 0,
      isIntrastate,
      invoicedBy: "aggregator",
      warning:
        "Aggregator invoices GST under Sec 9(5) — restaurant must NOT double-charge. Report in GSTR-1 Table 14(b).",
    }
  }

  // ── Alcohol portion (outside GST — state excise/VAT separately) ──────────
  if (ctx.hasAlcohol) {
    return {
      gstRate: 0,
      gstAmount: 0,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 0,
      isIntrastate,
      invoicedBy: "restaurant",
      warning:
        "Alcohol portion taxed under state excise/VAT — not under GST.",
    }
  }

  // ── Composition scheme (5% flat, no ITC, no alcohol, no inter-state) ─────
  if (ctx.isCompositionScheme) {
    const rate = 5
    const taxAmount = round2((taxableAmount * rate) / 100)
    // Composition scheme doesn't split CGST/SGST — flat 5% output tax paid by
    // the composition dealer under section 10. We surface it as a single
    // gstAmount; cgst/sgst/igst stay 0 to make clear no split is claimed.
    return {
      gstRate: rate,
      gstAmount: taxAmount,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 0,
      isIntrastate,
      invoicedBy: "restaurant",
      warning:
        "Composition scheme — file CMP-08 quarterly + GSTR-4 annual. No ITC, no alcohol, no inter-state.",
    }
  }

  // ── Specified premises (hotel restaurant, room tariff ≥ ₹7,500/night) ────
  // ── Outdoor catering — both 18% with ITC available ───────────────────────
  let rate = 5
  let warning: string | undefined
  if (ctx.isSpecifiedPremises) {
    rate = 18
    warning =
      "Specified premises (hotel restaurant, room tariff ≥ ₹7,500/night) — 18% GST applies, ITC available."
  } else if (ctx.isOutdoorCatering) {
    rate = 18
    warning = "Outdoor catering — 18% GST applies, ITC available."
  }

  // ── Standalone (dine-in / takeaway / cloud-kitchen) — 5% ─────────────────
  const taxAmount = round2((taxableAmount * rate) / 100)
  let cgstAmount = 0
  let sgstAmount = 0
  let igstAmount = 0
  if (isIntrastate) {
    cgstAmount = round2(taxAmount / 2)
    sgstAmount = round2(taxAmount - cgstAmount)
  } else {
    igstAmount = taxAmount
  }

  return {
    gstRate: rate,
    gstAmount: taxAmount,
    cgstAmount,
    sgstAmount,
    igstAmount,
    isIntrastate,
    invoicedBy: "restaurant",
    warning,
  }
}

// ─── validateOrderGst ───────────────────────────────────────────────────────
/** Defensive check — used by POS checkout to enforce the non-double-invoice
 *  rule. If `order.aggregatorGstIncl === true` AND `order.gstAmount > 0`, the
 *  order is in violation of Sec 9(5) — the aggregator is the deemed supplier
 *  and the restaurant must NOT also charge GST on the same sale.
 *
 *  Returns `{ valid: false, error }` when in violation — the POS checkout
 *  route surfaces this as HTTP 422. */
export function validateOrderGst(order: {
  aggregatorGstIncl?: boolean
  gstAmount?: number | null
}): OrderGstValidation {
  const aggregatorGstIncl = Boolean(order.aggregatorGstIncl)
  const gstAmount = Number(order.gstAmount ?? 0)
  if (aggregatorGstIncl && gstAmount > 0) {
    return {
      valid: false,
      error:
        "CRITICAL: Aggregator order has GST charged by restaurant — Sec 9(5) violation. Aggregator is deemed supplier; restaurant must not double-invoice.",
    }
  }
  return { valid: true }
}

// ─── buildGstContextForOrder ─────────────────────────────────────────────────
/** Convenience helper — combine the tenant's premises defaults (from
 *  detectPremisesType) with per-order specifics (channel, alcohol flag, and
 *  optional customer state/gstin from the order's customer snapshot).
 *
 *  Used by the POS checkout flow to assemble the GstContext in one call. */
export async function buildGstContextForOrder(
  tenantId: string,
  order: {
    channel: OrderChannel
    aggregatorPlatform?: string | null
    customerState?: string | null
    customerGstin?: string | null
  },
  opts: { hasAlcohol?: boolean } = {},
): Promise<GstContext> {
  const defaults = await detectPremisesType(tenantId)
  return {
    channel: order.channel,
    premisesType: defaults.premisesType,
    isCompositionScheme: defaults.isCompositionScheme,
    aggregatorPlatform:
      (order.aggregatorPlatform as GstContext["aggregatorPlatform"]) ?? null,
    hasAlcohol: Boolean(opts.hasAlcohol),
    isSpecifiedPremises: defaults.isSpecifiedPremises,
    isOutdoorCatering: defaults.isOutdoorCatering,
    customerState: order.customerState ?? null,
    customerGstin: order.customerGstin ?? null,
  }
}
