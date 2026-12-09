// asset-promotion-pricing.ts — per-send cost calculation for paid promotions.
//
// Phase 3 pricing model:
//   - Pay-per-send (NOT pay-per-click) — predictable cost for the business.
//   - Tiered per-send price: smaller audiences pay MORE per send (because
//     they're more targeted / higher-intent), larger audiences pay LESS
//     (because they're broader / lower-intent). The opposite of Meta Ads
//     (where broader is cheaper per impression but smaller is cheaper per
//     click). For ASSET, small audiences are the ones the business wants to
//     reach (e.g. "people who inquired about grocery in Mumbai"), so they
//     cost more per send — but the conversion rate is higher.
//   - + a fixed ₹50 platform fee per campaign (covers moderation cost).
//
// Tier table:
//   audience ≤ 500      → ₹1.50 per send
//   audience ≤ 2,000    → ₹1.00 per send
//   audience ≤ 10,000   → ₹0.75 per send
//   audience > 10,000   → ₹0.50 per send
//
// Example: 3,210 consumers × ₹0.75 = ₹2,407 + ₹50 platform fee = ₹2,457 total.

export interface PromoCost {
  perSendPaise: number     // cost per send in paise (₹1.50 = 150 paise)
  subtotalPaise: number    // perSendPaise × audienceSize
  platformFeePaise: number // ₹50 = 5000 paise (flat per campaign)
  totalPaise: number       // subtotalPaise + platformFeePaise
}

const COST_PER_SEND = [
  { max: 500, pricePaise: 150 },        // ₹1.50
  { max: 2000, pricePaise: 100 },       // ₹1.00
  { max: 10000, pricePaise: 75 },       // ₹0.75
  { max: Infinity, pricePaise: 50 },    // ₹0.50
] as const

const PLATFORM_FEE_PAISE = 5000  // ₹50 per campaign

/**
 * Calculate the cost of a paid promotion based on the audience size.
 *
 * @param audienceSize number of consumers that will receive the push
 * @returns { perSendPaise, subtotalPaise, platformFeePaise, totalPaise }
 *
 * @example
 *   calculatePromoCost(3210) → { perSendPaise: 75, subtotalPaise: 240750, platformFeePaise: 5000, totalPaise: 245750 }
 *   // ₹0.75 × 3,210 + ₹50 = ₹2,407.50 + ₹50 = ₹2,457.50
 */
export function calculatePromoCost(audienceSize: number): PromoCost {
  const tier = COST_PER_SEND.find((t) => audienceSize <= t.max) ?? COST_PER_SEND[COST_PER_SEND.length - 1]
  const perSendPaise = tier.pricePaise
  const subtotalPaise = perSendPaise * audienceSize
  const platformFeePaise = PLATFORM_FEE_PAISE
  const totalPaise = subtotalPaise + platformFeePaise
  return { perSendPaise, subtotalPaise, platformFeePaise, totalPaise }
}

/** Format an amount in paise as a readable INR string (e.g. "₹2,457.50"). */
export function formatPaiseAsInr(paise: number): string {
  const inr = paise / 100
  return "₹" + inr.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** The flat platform fee (₹50) — exposed for the UI to display upfront. */
export const PLATFORM_FEE_PAISE_EXPORT = PLATFORM_FEE_PAISE

/** Min/max wallet topup amounts in paise (₹500 to ₹1,00,000). */
export const MIN_TOPUP_PAISE = 50000     // ₹500
export const MAX_TOPUP_PAISE = 10000000  // ₹1,00,000
