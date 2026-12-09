// asset-promotion-templates.ts — 6 prebuilt campaign templates based on the
// Swiggy/Zomato push-notification playbook (research report §3).
//
// Each template is a one-click starting point that pre-fills the 5-step
// wizard. The templates cover the 6 most effective push patterns for Indian
// small businesses:
//   1. Reorder nudge — remind past customers to reorder
//   2. Win-back — re-engage consumers who haven't visited in 30+ days
//   3. Shopping window nudge — send during peak shopping hours
//   4. Flash deal — time-bound offer (2-4 hour window)
//   5. Social proof — highlight popularity
//   6. Festival / event — tie to a festival or local event
//
// The templates use {{business}} as a placeholder that's auto-replaced with
// the business's name at creation time. The business can edit all fields
// after applying a template.

export interface PromotionTemplate {
  key: string
  name: string
  description: string
  objective: "footfall" | "offer" | "listing_spotlight" | "event"
  suggestedTitle: string
  suggestedBody: string
  suggestedCta: "visit_storefront" | "order_whatsapp" | "call_now" | "view_offer"
  suggestedAudienceCriteria: {
    city?: string
    categories?: string[]
    recencyDays?: number
    excludeFollowers?: boolean
    excludeInquirers?: boolean
    excludeRecentClicks?: boolean
  }
  icon: string  // lucide-react icon name
}

export const PROMOTION_TEMPLATES: PromotionTemplate[] = [
  {
    key: "reorder_nudge",
    name: "Reorder nudge",
    description: "Remind past customers to reorder. Best for grocery, pharmacy, salon.",
    objective: "offer",
    suggestedTitle: "{{business}} restocked 🛒",
    suggestedBody: "Your favourites are back in stock. Order now before they're gone.",
    suggestedCta: "order_whatsapp",
    suggestedAudienceCriteria: { excludeFollowers: false, excludeInquirers: false, recencyDays: 30 },
    icon: "ShoppingCart",
  },
  {
    key: "win_back",
    name: "Win-back",
    description: "Re-engage consumers who haven't visited in 30+ days.",
    objective: "offer",
    suggestedTitle: "We miss you at {{business}} 🙏",
    suggestedBody: "Here's 15% off your next order. Valid this week only.",
    suggestedCta: "view_offer",
    suggestedAudienceCriteria: { recencyDays: 90, excludeFollowers: true },
    icon: "HeartHandshake",
  },
  {
    key: "window_nudge",
    name: "Shopping window nudge",
    description: "Send during peak shopping hours (11 AM lunch, 6 PM dinner, Saturday morning).",
    objective: "footfall",
    suggestedTitle: "Lunch break? 🍱",
    suggestedBody: "Fresh lunch specials at {{business}}. Order now for quick delivery.",
    suggestedCta: "order_whatsapp",
    suggestedAudienceCriteria: { recencyDays: 30 },
    icon: "Clock",
  },
  {
    key: "flash_deal",
    name: "Flash deal",
    description: "Time-bound offer (2-4 hour window). Creates urgency.",
    objective: "offer",
    suggestedTitle: "⚡ Flash sale at {{business}}!",
    suggestedBody: "Flat 25% off for the next 3 hours only. Limited stock.",
    suggestedCta: "view_offer",
    suggestedAudienceCriteria: {},
    icon: "Zap",
  },
  {
    key: "social_proof",
    name: "Social proof",
    description: "Highlight popularity — '500+ orders this week'.",
    objective: "footfall",
    suggestedTitle: "🔥 Trending on ASSET: {{business}}",
    suggestedBody: "500+ orders this week. See what everyone's buying.",
    suggestedCta: "visit_storefront",
    suggestedAudienceCriteria: {},
    icon: "TrendingUp",
  },
  {
    key: "festival_event",
    name: "Festival / event",
    description: "Tie to a festival (Diwali, Holi, Eid) or local event.",
    objective: "event",
    suggestedTitle: "🪔 Diwali Sale at {{business}}",
    suggestedBody: "Festive offers on sweets, snacks, and gift hampers. Limited stock.",
    suggestedCta: "visit_storefront",
    suggestedAudienceCriteria: {},
    icon: "Sparkles",
  },
]

/**
 * Replace {{business}} in a template's title + body with the business's name.
 * Called by the POST /promotion route when a template is applied.
 */
export function applyTemplate(
  template: PromotionTemplate,
  businessName: string,
): { title: string; body: string; objective: string; ctaType: string; audienceCriteria: any } {
  return {
    title: template.suggestedTitle.replace(/\{\{business\}\}/g, businessName),
    body: template.suggestedBody.replace(/\{\{business\}\}/g, businessName),
    objective: template.objective,
    ctaType: template.suggestedCta,
    audienceCriteria: template.suggestedAudienceCriteria,
  }
}
