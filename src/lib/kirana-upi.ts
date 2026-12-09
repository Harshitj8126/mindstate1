// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — UPI helpers (Part 5: bharatshop port)
// ─────────────────────────────────────────────────────────────────────────────
// Generates UPI deep-link URLs (upi://pay?...) for collection-from-customer
// flows, plus transaction-id generation and INR currency formatting helpers.
// MCC 5411 = "Grocery Stores, Supermarkets" per Visa/Mastercard merchant
// category codes — used by some UPI apps for transaction classification.

const MCC_GROCERY = "5411"

export interface UpiLinkParams {
  vpa: string                       // payee VPA e.g. "shop@okhdfcbank"
  name: string                      // payee name (param "pn")
  amount: number                    // amount in INR (param "am")
  description?: string              // transaction note (param "tn")
  transactionId?: string            // merchant transaction ref (param "tr")
}

/**
 * Generate a UPI deep link: upi://pay?pa=...&pn=...&am=245.00&tn=...&tr=...&cu=INR&mc=5411
 * All values are URL-encoded. Amount is fixed to 2 decimal places per the UPI spec.
 */
export function generateUPILink(params: UpiLinkParams): string {
  const { vpa, name, amount, description, transactionId } = params
  const qs = new URLSearchParams({
    pa: vpa,
    pn: name,
    am: amount.toFixed(2),
    cu: "INR",
    mc: MCC_GROCERY,
  })
  if (description) qs.set("tn", description.slice(0, 80))
  if (transactionId) qs.set("tr", transactionId.slice(0, 35))
  return `upi://pay?${qs.toString()}`
}

/**
 * Generate a transaction id shaped: BS{timestamp_base36}{random_4_chars}
 * - "BS" prefix marks it as a bharatshop / kirana-side transaction.
 * - timestamp_base36 makes the id sortable + compact.
 * - 4 random alphanumerics give collision-resistance within the same millisecond.
 */
export function generateTransactionId(): string {
  const ts = Date.now().toString(36).toUpperCase()
  const rnd = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, "0")
  return `BS${ts}${rnd}`
}

/**
 * Format an amount in INR using the Indian numbering system (lakh / crore
 * comma grouping). Returns e.g. "₹1,23,456.00".
 */
export function formatINR(amount: number): string {
  const fmt = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return fmt.format(amount)
}

/**
 * Validate a UPI VPA. Accepts the standard pattern:
 *   username@bank-handle
 * - username: 2-256 chars of [a-zA-Z0-9.\-_]
 * - bank-handle: starts with a letter, 1-64 chars of [a-zA-Z0-9.\-_]
 *
 * Examples that pass: shop@okhdfcbank, raj.99-1@upi, store_1@axisbank
 * Examples that fail: @okhdfcbank (no username), shop@ (no handle), sh op@ok (space)
 */
const VPA_REGEX = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9.\-_]{1,64}$/

export function validateUpiVpa(vpa: string): boolean {
  if (typeof vpa !== "string") return false
  return VPA_REGEX.test(vpa.trim())
}
