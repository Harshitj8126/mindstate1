// src/lib/r5-marketer/broadcast-generator.ts
//
// R5 Marketer — Phase 1B: AI Broadcast Content Generator.
//
// Uses simpleChat (Gemini Flash — fast + cost-efficient) to generate
// compelling WhatsApp broadcast messages in 12 Indian languages. Generates
// 2 variants (A + B) for A/B testing when the opportunity type is "festival"
// or "cross_sell".

import { simpleChat } from "@/lib/ai"
import type { R5Opportunity } from "./opportunity-detector"

export interface BroadcastContent {
  content: string
  variantB?: string
}

// ─── 1.1 generateBroadcastContent ──────────────────────────────────────────

export async function generateBroadcastContent(
  tenantId: string,
  opportunity: R5Opportunity,
  businessName: string,
  language: string = "en",
): Promise<BroadcastContent> {
  // Determine the language suffix
  let languageSuffix = ""
  try {
    const { getR7LanguageSuffix } = await import("../r7-assistant/multilingual")
    languageSuffix = getR7LanguageSuffix(language)
  } catch {}

  // Closed-loop learning fix: load the owner's R5MarketingPreferences (set by
  // applyABTestInsights from prior A/B test winners) so the broadcast tone +
  // offer type reflect what has worked in the past.
  let preferredTone: string | null = null
  let preferredOfferType: string | null = null
  try {
    const { getR5Preferences } = await import("./learning-service")
    const prefs = await getR5Preferences(tenantId)
    preferredTone = prefs.preferredTone
    preferredOfferType = prefs.preferredOfferType
  } catch {}

  // Build the system prompt — include the learned tone preference
  const toneHint = preferredTone === "casual"
    ? " Use a casual, friendly tone."
    : preferredTone === "formal"
      ? " Use a formal, respectful tone."
      : preferredTone === "festive"
        ? " Use a festive, celebratory tone."
        : ""

  const systemPrompt = `You are a marketing copywriter for an Indian business. Write a compelling WhatsApp broadcast message. ${languageSuffix}${toneHint}

Rules:
- Keep it under 500 characters
- Use ₹ for amounts
- Include a clear CTA ("Reply YES to claim", "Visit us today")
- Use 1-2 emojis (relevant to the offer)
- Don't use customer phone numbers or PII
- Be warm + friendly`

  // Build the user prompt from the opportunity — include the preferred offer type
  const userPrompt = buildContentPrompt(opportunity, businessName, false, preferredOfferType)

  // Generate the primary content
  let content = ""
  try {
    content = await simpleChat(systemPrompt, userPrompt)
    content = content.trim()
    if (content.length > 500) content = content.slice(0, 497) + "…"
  } catch (err: any) {
    console.error("[r5-broadcast-gen] LLM call failed:", err?.message || err)
    content = generateFallbackContent(opportunity, businessName)
  }

  // Generate variant B for A/B testing (festival, cross_sell, + ab_test)
  // Closed-loop fix: ab_test was missing from the variantB generation list,
  // so ab_test opportunities never produced 2 variants → executeR5BroadcastProposal
  // never dispatched to executeABTestBroadcast (the variantB check is the trigger).
  let variantB: string | undefined
  if (opportunity.type === "festival" || opportunity.type === "cross_sell" || opportunity.type === "ab_test") {
    try {
      // Closed-loop learning: variant B should test the OPPOSITE offer type from
      // the preferred one (so the next A/B test actually learns something new)
      const oppositeOfferType = preferredOfferType === "flat" ? "percentage" : preferredOfferType === "percentage" ? "flat" : null
      const variantBPrompt = buildContentPrompt(opportunity, businessName, true, oppositeOfferType)
      variantB = await simpleChat(systemPrompt, variantBPrompt)
      variantB = variantB.trim()
      if (variantB.length > 500) variantB = variantB.slice(0, 497) + "…"
    } catch {
      variantB = undefined
    }
  }

  return { content, variantB }
}

// ─── 1.2 Per-opportunity content prompts ─────────────────────────────────────
//
// preferredOfferType (closed-loop learning): if set, the prompt uses the
// preferred offer type ("percentage" or "flat"). If variantB=true, the prompt
// uses the OPPOSITE of the preferred type (so the A/B test actually tests a
// new dimension). If preferredOfferType is null, no offer-type hint is added.

function buildContentPrompt(opp: R5Opportunity, businessName: string, variantB = false, preferredOfferType: string | null = null): string {
  const offer = opp.actionData?.offer || "special offer"

  // If we have a preferred offer type, hint it; variant B uses the opposite
  let offerHint = ""
  if (preferredOfferType) {
    if (variantB) {
      offerHint = preferredOfferType === "percentage"
        ? "Use a flat discount (e.g. '₹100 off') for this variant."
        : "Use a percentage discount (e.g. '20% off') for this variant."
    } else {
      offerHint = preferredOfferType === "percentage"
        ? "Use a percentage discount (e.g. '20% off')."
        : "Use a flat discount (e.g. '₹100 off')."
    }
  }

  const variantHint = variantB
    ? (offerHint ? ` ${offerHint} Write a DIFFERENT version with a different CTA.` : " Write a DIFFERENT version with a different offer structure (e.g. flat discount vs percentage, or different CTA).")
    : (offerHint ? ` ${offerHint}` : "")

  switch (opp.type) {
    case "festival":
      return `Write a WhatsApp broadcast for ${businessName} for ${opp.actionData?.festivalName || "an upcoming festival"}.
Offer: ${offer}
Target audience: all customers
${variantHint}
Make it festive + exciting. Include the festival name.`

    case "churn_winback":
      return `Write a WhatsApp winback broadcast for ${businessName}.
Target: customers who haven't visited in 90+ days.
Offer: ${offer}
Tone: warm, personal, "we miss you"
${variantHint}`

    case "slow_stock":
      return `Write a WhatsApp clearance broadcast for ${businessName}.
Products on clearance: ${(opp.actionData?.items || []).map((i: any) => i.name).join(", ")}
Offer: ${offer}
Tone: urgent, "limited stock"
${variantHint}`

    case "cross_sell":
      return `Write a WhatsApp cross-sell broadcast for ${businessName}.
Product A (already purchased): ${opp.actionData?.productA || "a product"}
Product B (recommendation): ${opp.actionData?.productB || "another product"}
Offer: ${offer}
${variantHint}`

    case "upsell":
      return `Write a WhatsApp upsell broadcast for ${businessName}.
Target: VIP customers
Offer: ${offer}
Tone: exclusive, "valued customer"
${variantHint}`

    case "seasonal_trend":
      return `Write a WhatsApp seasonal broadcast for ${businessName}.
Season: ${opp.actionData?.season || "current season"}
Products: ${(opp.actionData?.products || []).join(", ")}
Offer: ${offer}
${variantHint}`

    case "ab_test":
      return `Write a WhatsApp broadcast for ${businessName}.
Offer: ${offer}
Test dimension: ${opp.actionData?.testDimension || "offer_type"}
${variantHint}`

    default:
      return `Write a WhatsApp broadcast for ${businessName}.
Offer: ${offer}
${variantHint}`
  }
}

// ─── 1.3 Fallback content (when LLM fails) ────────────────────────────────────

function generateFallbackContent(opp: R5Opportunity, businessName: string): string {
  const offer = opp.actionData?.offer || "special offer"
  switch (opp.type) {
    case "festival":
      return `🎉 ${opp.actionData?.festivalName || "Festival"} Special at ${businessName}! ${offer}. Reply YES to claim! 🙏`
    case "churn_winback":
      return `Hi, we miss you at ${businessName}! ${offer}. Reply YES to claim. 🙏`
    case "slow_stock":
      return `🏷️ Clearance Sale at ${businessName}! ${offer}. Limited stock — first come first serve! 🛒`
    case "cross_sell":
      return `Hi, based on your purchase, you might like this from ${businessName}: ${offer}. Reply YES to order! 🎁`
    case "upsell":
      return `Hi valued customer, enjoy ${offer} at ${businessName}. Reply YES to claim! ✨`
    case "seasonal_trend":
      return `🍂 Seasonal Special at ${businessName}! ${offer}. Visit us today! 🌟`
    default:
      return `Special offer at ${businessName}: ${offer}. Reply YES to claim! 🎉`
  }
}
