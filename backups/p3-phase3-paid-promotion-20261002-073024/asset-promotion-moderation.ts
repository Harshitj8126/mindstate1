// asset-promotion-moderation.ts — auto-scan moderation for paid ASSET
// promotions.
//
// Phase 3 implementation:
//   1. Banned-keywords check: title + body against a banned-keywords JSON.
//      Case-insensitive substring match. Returns { passed: false, reason:
//      "banned_keyword: <category>:<word>" } if any banned term is found.
//   2. URL whitelist check: ctaUrl must start with the ASSET app domain OR
//      be a wa.me / tel: deep link (for order_whatsapp / call_now CTAs).
//   3. Text length + image-spec validation (defense-in-depth — the route
//      layer already enforces these, but we double-check here).
//   4. Image-hash check: NOT implemented in v1 — we don't maintain a banned
//      image hash list. Phase 4+ can add perceptual-hash comparison.
//   5. Returns { passed: true } if all checks pass.
//
// Used by:
//   - The POST /api/v1/asset/promotion route (paid flow): runs auto-scan,
//     sets reviewStatus + status accordingly. If auto-scan fails → status
//     "rejected" + 422 to the caller.
//   - The admin /review-queue endpoint: shows the auto-scan result next to
//     each pending_human promotion, so the reviewer has context.
//
// The banned-keywords list is in `asset-promotion-banned-keywords.json` so
// non-engineers can update it without code changes.

import bannedKeywords from "./asset-promotion-banned-keywords.json"

export interface AutoScanResult {
  passed: boolean
  reason?: string  // when passed=false: "banned_keyword: <category>:<word>" | "invalid_url" | "text_too_long" | "missing_image"
  /** The specific banned word that was found, if any — for the rejection message. */
  bannedWord?: string
  /** The category of the banned word, if any — e.g. "tobacco", "alcohol". */
  bannedCategory?: string
}

interface PromotionForScan {
  title: string
  body: string
  ctaUrl: string
  ctaType: string
  imageUrl: string | null
  audienceType: string  // free audiences skip the image requirement
}

// The ASSET app's expected domains. The ctaUrl must start with one of these,
// OR be a wa.me / tel: deep link (for the WhatsApp / Call CTAs).
const ASSET_BASE_URL = process.env.NEXT_PUBLIC_ASSET_APP_URL || `https://${process.env.NEXT_PUBLIC_APP_DOMAIN || "asset.mindstack.ai"}`
const ALLOWED_URL_PREFIXES = [
  ASSET_BASE_URL,
  "https://asset.mindstack.ai",
  "https://wa.me/",
  "https://api.whatsapp.com/",
  "tel:",
]

/**
 * Auto-scan a promotion for banned content + invalid URLs.
 *
 * Runs synchronously (no LLM call) — fast (< 5ms even for long titles/bodies).
 *
 * @param promotion the promotion to scan (title, body, ctaUrl, ctaType, imageUrl, audienceType)
 * @returns { passed: boolean, reason?: string, bannedWord?: string, bannedCategory?: string }
 *
 * When passed=false, the calling route should:
 *   - For paid promos: set status="rejected", reviewStatus="rejected",
 *     reviewReason=<reason>, and return 422 to the caller.
 *   - For free promos: also reject (don't let banned content through just
 *     because it's free).
 */
export function autoScanPromotion(promotion: PromotionForScan): AutoScanResult {
  // 1. Banned-keywords check (case-insensitive substring match).
  const text = `${promotion.title} ${promotion.body}`.toLowerCase()
  for (const [category, words] of Object.entries(bannedKeywords)) {
    if (category.startsWith("_")) continue  // skip meta keys like _comment
    if (!Array.isArray(words)) continue
    for (const word of words) {
      const wordLower = (word as string).toLowerCase()
      if (text.includes(wordLower)) {
        return {
          passed: false,
          reason: `banned_keyword: ${category}:${word}`,
          bannedWord: word as string,
          bannedCategory: category,
        }
      }
    }
  }

  // 2. URL whitelist check.
  const ctaUrl = promotion.ctaUrl || ""
  const urlOk = ALLOWED_URL_PREFIXES.some((prefix) => ctaUrl.startsWith(prefix))
  if (!urlOk) {
    return { passed: false, reason: "invalid_url" }
  }

  // 3. Text length check (defense-in-depth).
  if (promotion.title.length > 50) {
    return { passed: false, reason: "text_too_long: title exceeds 50 chars" }
  }
  if (promotion.body.length > 150) {
    return { passed: false, reason: "text_too_long: body exceeds 150 chars" }
  }

  // 4. Image required for paid (targeted) promos.
  if (promotion.audienceType === "targeted" && !promotion.imageUrl) {
    return { passed: false, reason: "missing_image: paid promotions require a poster image" }
  }

  // 5. (Phase 4+) Image-hash check — not yet implemented.

  return { passed: true }
}

/**
 * Human-readable reason for the UI to display when auto-scan fails.
 * Maps the machine-readable reason codes to friendly text.
 */
export function describeScanFailure(result: AutoScanResult): string {
  if (result.passed || !result.reason) return ""
  if (result.reason.startsWith("banned_keyword:")) {
    return `Your promotion contains a banned term ("${result.bannedWord}" in the ${result.bannedCategory} category). Please remove it and try again.`
  }
  if (result.reason === "invalid_url") {
    return "The call-to-action URL is invalid. It must point to your ASSET storefront."
  }
  if (result.reason.startsWith("text_too_long:")) {
    return "Your promotion text exceeds the character limit."
  }
  if (result.reason.startsWith("missing_image:")) {
    return "A poster image is required for paid promotions. Please upload one (1024×512, 2:1, ≤500 KB)."
  }
  return "Your promotion was flagged by our content review. Please contact support if you believe this is an error."
}
