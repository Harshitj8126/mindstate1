// src/lib/r7-assistant/pii-redaction.ts
//
// R7 Personal Assistant — PII Redaction Helper.
//
// Per Phase 2 Do Not #3: "Do NOT send customer phone numbers in query/insight
// responses without redaction. Show 'Priya S. (+91****6543)' not the full
// number."
//
// This module redacts customer phone numbers + names in any owner-facing
// response. The owner sees enough to identify the customer (first name +
// last 4 digits of the phone) but not the full PII. The full PII remains
// available in the dashboard for the owner when needed.
//
// Used by:
//   - query-handler.ts (handleKhaataQuery — top dues list)
//   - insight-handler.ts (handleTopCustomers, handleChurnRisk, handleKhaataAging)
//   - conversation-manager.ts (handleEscalationReview — escalated customer list)
//   - command-handler.ts (handleSendReminderCommand — confirmation message)
//   - context-builder.ts (khaataSummary.topDues — used by the LLM briefing)

/**
 * Redact a phone number to show only the last 4 digits.
 *
 * Examples:
 *   "+919876543210" → "+91****3210"   (India — country code +91)
 *   "+14155551234"  → "+1****1234"    (USA — country code +1)
 *   "+447911123456" → "+44****3456"  (UK — country code +44)
 *   "919876543210"  → "****3210"     (no country code prefix)
 *   "9876543210"    → "****3210"      (no country code prefix)
 *   null / ""       → "(no phone on file)"
 *
 * Country code detection: recognizes +91 (India), +1 (USA/Canada), +44 (UK),
 * +61 (Australia), +971 (UAE), +65 (Singapore), +86 (China), +81 (Japan),
 * +49 (Germany), +33 (France) — the most common country codes for the
 * target market (India + diaspora).
 */
export function redactPhone(phone: string | null | undefined): string {
  if (!phone) return "(no phone on file)"
  const digits = phone.replace(/[^\d]/g, "")
  if (digits.length < 4) return "(invalid phone)"
  const last4 = digits.slice(-4)

  // Detect the country code from the leading +XX prefix
  // Common country codes (2-digit) — India, UK, UAE, Singapore, China, Japan, Germany, France, etc.
  // 1-digit — USA/Canada
  // 3-digit — rare (mostly none for our target market)
  const known2Digit = ["91", "44", "971", "65", "86", "81", "49", "33", "61"]
  const known1Digit = ["1"]

  if (phone.startsWith("+")) {
    // Try 2-digit country code first
    const first2 = digits.slice(0, 2)
    if (known2Digit.includes(first2)) {
      return `+${first2}****${last4}`
    }
    // Try 1-digit country code
    const first1 = digits.slice(0, 1)
    if (known1Digit.includes(first1)) {
      return `+${first1}****${last4}`
    }
    // Fallback: use first 2 digits as the country code
    return `+${first2}****${last4}`
  }
  return `****${last4}`
}

/**
 * Redact a customer name to first name + last initial.
 *
 * Examples:
 *   "Priya Sharma" → "Priya S."
 *   "Rajesh Kumar" → "Rajesh K."
 *   "Anita"        → "Anita"
 *   null / ""      → "Customer"
 */
export function redactName(name: string | null | undefined): string {
  if (!name) return "Customer"
  const parts = name.trim().split(/\s+/)
  if (parts.length === 1) return parts[0]
  return `${parts[0]} ${parts[1][0]}.`
}

/**
 * Format a customer's display for owner-facing responses:
 *   "Priya S. (+91****3210)"
 * Combines redacted name + redacted phone.
 */
export function redactCustomerDisplay(
  name: string | null | undefined,
  phone: string | null | undefined,
): string {
  const rName = redactName(name)
  const rPhone = redactPhone(phone)
  return `${rName} (${rPhone})`
}

/**
 * Redact all phone numbers found in an arbitrary text string.
 * Replaces any sequence of 10+ digits (optionally prefixed with +) with
 * a redacted form. Used when an LLM response or a service-generated
 * message might contain phone numbers we need to scrub.
 *
 * Example:
 *   "Call Priya at +919876543210 or visit us" → "Call Priya at +91****3210 or visit us"
 */
export function redactPhonesInText(text: string): string {
  if (!text) return text
  // Match +<1-3 digits><10 digits> OR a 10-digit run
  return text.replace(/\+?(\d{1,3})?(\d{5,})(\d{4})/g, (match, cc, _middle, last4) => {
    const ccPrefix = cc ? `+${cc}` : ""
    return `${ccPrefix}****${last4}`
  })
}
