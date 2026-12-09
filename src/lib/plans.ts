// Plan tier configuration — single source of truth for limits & pricing.
// Real prices from PRD/GTM docs (in INR).

export type PlanTier = "student" | "starter" | "growth" | "professional" | "business"

export interface PlanConfig {
  id: PlanTier
  name: string
  tagline: string
  monthly: number        // INR / month
  annual: number         // INR / year (2 months free)
  queryLimit: number     // queries / month
  maxChatbots: number    // 0 = unlimited
  maxDocPages: number    // 0 = unlimited
  maxPosConnections: number
  whatsapp: boolean
  customBranding: boolean
  apiAccess: boolean
  whiteLabelDashboard: boolean
  prioritySupport: boolean
  features: string[]
  target: string
  popular?: boolean
  // P3 Phase 2: monthly send limit for FREE ASSET promotions (followers +
  // past inquirers audiences). Paid targeted audiences (Phase 3) are
  // billed separately via the prepaid wallet, so this limit doesn't apply
  // to them.
  assetPromoSendLimit: number
}

export const PLANS: Record<PlanTier, PlanConfig> = {
  student: {
    id: "student",
    name: "Student / SSIP",
    tagline: "For students, hackathons & college entrepreneurs",
    monthly: 0,
    annual: 0,
    queryLimit: 100,
    maxChatbots: 1,
    maxDocPages: 10,
    maxPosConnections: 0,
    whatsapp: false,
    customBranding: false,
    apiAccess: false,
    whiteLabelDashboard: false,
    prioritySupport: false,
    assetPromoSendLimit: 100,
    features: [
      "1 chatbot",
      "100 queries / month",
      "Website widget only",
      "10-page document limit",
      "Upgrade after grant received",
    ],
    target: "Students, college entrepreneurs, hackathon projects",
  },
  starter: {
    id: "starter",
    name: "Starter",
    tagline: "For solo service providers & single-outlet shops",
    monthly: 499,
    annual: 4999,
    queryLimit: 500,
    maxChatbots: 1,
    maxDocPages: 20,
    maxPosConnections: 0,
    whatsapp: false,
    customBranding: false,
    apiAccess: false,
    whiteLabelDashboard: false,
    prioritySupport: false,
    assetPromoSendLimit: 100,
    features: [
      "1 chatbot",
      "500 queries / month",
      "Website widget",
      "Basic branding",
      "20-page document upload",
      "Standard support",
    ],
    target: "Solo service provider, small tutor, single-outlet salon",
  },
  growth: {
    id: "growth",
    name: "Growth",
    tagline: "Most popular — for restaurants, medical stores & retailers",
    monthly: 999,
    annual: 9999,
    queryLimit: 3000,
    maxChatbots: 1,
    maxDocPages: 50,
    maxPosConnections: 0,
    whatsapp: true,
    customBranding: true,
    apiAccess: false,
    whiteLabelDashboard: false,
    prioritySupport: false,
    popular: true,
    assetPromoSendLimit: 500,
    features: [
      "1 chatbot",
      "3,000 queries / month",
      "WhatsApp + Website widget",
      "Custom chatbot name & avatar",
      "50-page document uploads",
      "After-sales RAG",
      "Basic analytics dashboard",
    ],
    target: "Restaurant, medical store, retailer",
  },
  professional: {
    id: "professional",
    name: "Professional",
    tagline: "Inventory Sync — for multi-branch & service businesses",
    monthly: 1999,
    annual: 19999,
    queryLimit: 10000,
    maxChatbots: 3,
    maxDocPages: 0,
    maxPosConnections: 1,
    whatsapp: true,
    customBranding: true,
    apiAccess: false,
    whiteLabelDashboard: false,
    prioritySupport: true,
    assetPromoSendLimit: 2000,
    features: [
      "3 chatbots",
      "10,000 queries / month",
      "WhatsApp + Website + SMS",
      "Live POS sync (Tally / Vyapar / Petpooja)",
      "Unlimited document uploads",
      "Human handoff rules",
      "Conversation exports",
      "Full analytics",
      "Priority support",
    ],
    target: "Multi-branch restaurant, property dealer, travel agency, insurance broker",
  },
  business: {
    id: "business",
    name: "Business",
    tagline: "Agency / Chain — for agencies reselling to clients",
    monthly: 4999,
    annual: 49999,
    queryLimit: 50000,
    maxChatbots: 0,
    maxDocPages: 0,
    maxPosConnections: 3,
    whatsapp: true,
    customBranding: true,
    apiAccess: true,
    whiteLabelDashboard: true,
    prioritySupport: true,
    assetPromoSendLimit: 5000,
    features: [
      "Unlimited chatbots",
      "50,000+ queries / month",
      "All channels",
      "White-label dashboard (your branding)",
      "API access",
      "Dedicated account manager",
      "SLA",
      "Everything in Professional",
    ],
    target: "Multi-outlet chains, digital agencies reselling to clients, franchise businesses",
  },
}

export const PLAN_LIST: PlanConfig[] = [
  PLANS.student,
  PLANS.starter,
  PLANS.growth,
  PLANS.professional,
  PLANS.business,
]

// ─── Bundles (MindStack Complete — default pricing shown) ────────────────────
export interface BundleConfig {
  id: string
  name: string
  monthly: number
  annual: number
  savings: number      // monthly savings vs buying separately
  includes: string
  features: string[]
  popular?: boolean
}

export const BUNDLES: BundleConfig[] = [
  {
    id: "starter-bundle",
    name: "Starter Bundle",
    monthly: 699,
    annual: 6999,
    savings: 99,
    includes: "Growth AI Chatbot + Basic Sync",
    features: [
      "Website widget chatbot",
      "WhatsApp chatbot",
      "Inventory sync every 30 min",
      "Up to 200 SKUs",
      "1 POS connection",
    ],
  },
  {
    id: "growth-bundle",
    name: "Growth Bundle",
    monthly: 1499,
    annual: 14999,
    savings: 199,
    includes: "Professional AI Chatbot + Standard Sync",
    features: [
      "Full WhatsApp + Website automation",
      "Inventory sync every 5 min",
      "Up to 1,000 SKUs",
      "Stock alerts",
      "Out-of-stock flagging",
    ],
    popular: true,
  },
  {
    id: "power-bundle",
    name: "Power Bundle",
    monthly: 3499,
    annual: 34999,
    savings: 999,
    includes: "Business AI Chatbot + Pro Sync",
    features: [
      "Multi-outlet coverage",
      "Near real-time sync",
      "Unlimited SKUs",
      "2 POS connections",
      "Multi-branch support",
      "Low-stock auto-alerts",
    ],
  },
]

// ─── POS types ────────────────────────────────────────────────────────────────
export interface PosType {
  id: string
  name: string
  businessType: string
  integrationMethod: string
  syncMode: string
  syncInterval: string
  available: boolean
}

export const POS_TYPES: PosType[] = [
  { id: "tally", name: "Tally ERP / TallyPrime", businessType: "Retail, wholesale, distribution", integrationMethod: "Tally ODBC + XML API (desktop agent)", syncMode: "Scheduled", syncInterval: "15 min", available: true },
  { id: "vyapar", name: "Vyapar", businessType: "Retail, mobile shops", integrationMethod: "REST API + OAuth 2.0", syncMode: "Scheduled", syncInterval: "5 min", available: true },
  { id: "petpooja", name: "Petpooja", businessType: "Restaurants, cloud kitchens", integrationMethod: "REST API + webhooks", syncMode: "Webhook + polling", syncInterval: "Real-time", available: true },
  { id: "marg", name: "Marg ERP", businessType: "Pharmacy, FMCG", integrationMethod: "Marg API + CSV export", syncMode: "Scheduled", syncInterval: "30 min", available: true },
  { id: "zoho", name: "Zoho Inventory", businessType: "SMBs, e-commerce", integrationMethod: "Zoho REST API + OAuth", syncMode: "Scheduled", syncInterval: "5 min", available: true },
  { id: "urbanpiper", name: "UrbanPiper", businessType: "Multi-outlet restaurants", integrationMethod: "UrbanPiper API + webhooks", syncMode: "Webhook", syncInterval: "Real-time", available: true },
  { id: "csv", name: "Excel / CSV (Universal)", businessType: "All segments", integrationMethod: "File watcher + parser", syncMode: "On file change", syncInterval: "Manual", available: true },
]

// ─── Business types (The 8 Master Verticals per MindStack AI PRD) ─────────────
export const BUSINESS_TYPES = [
  {
    id: "d2c_brands",
    verticalNum: 1,
    label: "Vertical #1: D2C & Emerging Consumer Brands",
    shortLabel: "D2C Brands",
    template: "template_4",
    templateName: "Template 4: D2C Omni-Channel & RWA Growth Hub",
    subBusinesses: "Skincare, Gourmet Foods, Health Supplements, Artisanal Coffee, Baby Care, Home Decor, Apparel D2C Brands",
    icon: "ShoppingBag",
  },
  {
    id: "food_beverage",
    verticalNum: 2,
    label: "Vertical #2: Food, Beverage, Bakeries & Cloud Kitchens",
    shortLabel: "Food & Beverage",
    template: "template_2",
    templateName: "Template 2: Kitchen, Menu & Recipe Food ERP",
    subBusinesses: "Local Restaurants, Cloud Kitchens, Cafes, Bakeries, Sweet Marts (Mithai), Ice Cream Parlors, Home Chefs",
    icon: "UtensilsCrossed",
  },
  {
    id: "pharmacies_wellness",
    verticalNum: 3,
    label: "Vertical #3: Pharmacies, Chemists & Wellness Retail",
    shortLabel: "Pharmacies & Wellness",
    template: "template_1",
    templateName: "Template 1: Product, Batch & Barcode Retail ERP",
    subBusinesses: "Medical Stores, Chemists, Ayurvedic/Organic Health Stores, Surgical & Optical Shops",
    icon: "Pill",
  },
  {
    id: "supermarkets_kirana",
    verticalNum: 4,
    label: "Vertical #4: Supermarkets, Kirana & Household Retail",
    shortLabel: "Supermarkets & Kirana",
    template: "template_1",
    templateName: "Template 1: Product, Batch & Barcode Retail ERP",
    subBusinesses: "Supermarkets, Kirana Stores, Fruit & Veg Marts, Dairy Parlors, Dry Fruit & Daily Electrical/Hardware Essentials",
    icon: "Store",
  },
  {
    id: "health_diagnostics",
    verticalNum: 5,
    label: "Vertical #5: Health, Diagnostics & Clinic Connect",
    shortLabel: "Health & Clinics",
    template: "template_3",
    templateName: "Template 3: Appointment, Tagging & Membership Light-ERP",
    subBusinesses: "Pathology/Diagnostic Labs, Dental Clinics, Physiotherapy, Eye Clinics, Pediatricians, Vet Clinics",
    icon: "Stethoscope",
  },
  {
    id: "academies_fitness",
    verticalNum: 6,
    label: "Vertical #6: Local Academies, Fitness & Memberships",
    shortLabel: "Academies & Fitness",
    template: "template_3",
    templateName: "Template 3: Appointment, Tagging & Membership Light-ERP",
    subBusinesses: "Gyms, Yoga/Pilates, Zumba, Kids Tuition, Coding/Music/Dance Classes, Swimming/Sports Coaching",
    icon: "GraduationCap",
  },
  {
    id: "salons_spas",
    verticalNum: 7,
    label: "Vertical #7: Salons, Spas & Personal Grooming",
    shortLabel: "Salons & Spas",
    template: "template_3",
    templateName: "Template 3: Appointment, Tagging & Membership Light-ERP",
    subBusinesses: "Unisex Salons, Barbershops, Nail/Lash Studios, Bridal Makeup Artists, Wellness Spas",
    icon: "Scissors",
  },
  {
    id: "laundry_appliances",
    verticalNum: 8,
    label: "Vertical #8: Laundry, Wardrobe & Home Appliance Care",
    shortLabel: "Laundry & Appliance Care",
    template: "template_3",
    templateName: "Template 3: Appointment, Tagging & Membership Light-ERP",
    subBusinesses: "Dry Cleaners, Laundry Hubs, Steam Ironing, Boutiques, Tailors, Shoe Spa, RO Purifier & AC AMC Service Hubs",
    icon: "Shirt",
  },
] as const

export type ErpTemplateId = "template_1" | "template_2" | "template_3" | "template_4"

const VERTICAL_EQUIVALENTS: Record<string, string[]> = {
  restaurant: ["restaurant", "food_beverage"],
  food_beverage: ["food_beverage", "restaurant"],
  salon: ["salon", "salons_spas"],
  salons_spas: ["salons_spas", "salon"],
  medical_store: ["medical_store", "pharmacies_wellness", "clinic", "health_diagnostics"],
  pharmacies_wellness: ["pharmacies_wellness", "medical_store"],
  clinic: ["clinic", "health_diagnostics", "medical_store"],
  health_diagnostics: ["health_diagnostics", "clinic", "medical_store"],
  coaching: ["coaching", "academies_fitness"],
  academies_fitness: ["academies_fitness", "coaching"],
  retail: ["retail", "kirana", "supermarkets_kirana", "d2c_brands"],
  kirana: ["kirana", "retail", "supermarkets_kirana"],
  supermarkets_kirana: ["supermarkets_kirana", "retail", "kirana"],
  services: ["services", "laundry_appliances"],
  laundry_appliances: ["laundry_appliances", "services"],
  msme: ["msme", "d2c_brands"],
  d2c_brands: ["d2c_brands", "msme", "retail"],
  auto_service: ["auto_service", "auto", "laundry_appliances"],
  auto: ["auto", "auto_service"],
}

/** Check if a tenant's businessType matches a legacy or master vertical target. */
export function isVerticalMatch(businessType: string | undefined, target: string): boolean {
  if (!businessType) return false
  if (businessType === target) return true
  const group = VERTICAL_EQUIVALENTS[target] || [target]
  return group.includes(businessType)
}

export function getErpTemplateForBusinessType(businessType: string | undefined): {
  templateId: ErpTemplateId
  templateName: string
  opsTabLabel: string
  verticalNumber: number
} {
  switch (businessType) {
    case "d2c_brands":
      return {
        templateId: "template_4",
        templateName: "Template 4: D2C Omni-Channel & RWA Growth Hub",
        opsTabLabel: "D2C Omni-Channel Hub",
        verticalNumber: 1,
      }
    case "food_beverage":
    case "restaurant":
      return {
        templateId: "template_2",
        templateName: "Template 2: Kitchen, Menu & Recipe Food ERP",
        opsTabLabel: "Kitchen POS & KOT",
        verticalNumber: 2,
      }
    case "pharmacies_wellness":
    case "medical_store":
      return {
        templateId: "template_1",
        templateName: "Template 1: Product, Batch & Barcode Retail ERP",
        opsTabLabel: "Pharmacy & Retail Ops",
        verticalNumber: 3,
      }
    case "supermarkets_kirana":
    case "retail":
    case "kirana":
    case "electronics":
      return {
        templateId: "template_1",
        templateName: "Template 1: Product, Batch & Barcode Retail ERP",
        opsTabLabel: "Retail & Kirana Ops",
        verticalNumber: 4,
      }
    case "health_diagnostics":
    case "clinic":
      return {
        templateId: "template_3",
        templateName: "Template 3: Appointment, Tagging & Membership Light-ERP",
        opsTabLabel: "Clinic & Diagnostics Ops",
        verticalNumber: 5,
      }
    case "academies_fitness":
    case "coaching":
      return {
        templateId: "template_3",
        templateName: "Template 3: Appointment, Tagging & Membership Light-ERP",
        opsTabLabel: "Academies & Fitness Ops",
        verticalNumber: 6,
      }
    case "salons_spas":
    case "salon":
      return {
        templateId: "template_3",
        templateName: "Template 3: Appointment, Tagging & Membership Light-ERP",
        opsTabLabel: "Salon & Spa Ops",
        verticalNumber: 7,
      }
    case "laundry_appliances":
    case "services":
    case "auto_service":
    case "auto":
    case "msme":
    case "agency":
    case "real_estate":
    case "travel":
      return {
        templateId: "template_3",
        templateName: "Template 3: Appointment, Tagging & Membership Light-ERP",
        opsTabLabel: "Laundry & Appliance Care Ops",
        verticalNumber: 8,
      }
    default:
      return {
        templateId: "template_1",
        templateName: "Template 1: Product, Batch & Barcode Retail ERP",
        opsTabLabel: "Retail & Pharmacy Ops",
        verticalNumber: 4,
      }
  }
}

// ─── Tone options ─────────────────────────────────────────────────────────────
export const TONE_OPTIONS = [
  { id: "formal", label: "Formal", desc: "Professional, respectful, business-formal" },
  { id: "friendly", label: "Friendly", desc: "Warm, conversational, approachable (default)" },
  { id: "casual", label: "Casual", desc: "Relaxed, informal, peer-to-peer" },
]

// ─── Escalation keywords ──────────────────────────────────────────────────────
export const ESCALATION_KEYWORDS = ["human", "agent", "person", "speak to", "call me", "help me"]

// ─── Helper: format INR ──────────────────────────────────────────────────────
export function formatINR(amount: number): string {
  if (amount === 0) return "Free"
  return `₹${amount.toLocaleString("en-IN")}`
}

// ─── AI Employee Roles (Prompt 04) ─────────────────────────────────────────
// 7 role archetypes the owner can "hire" on monthly subscription. Prices are
// aligned to Indian salary mental model (₹999-₹1,999/mo — cheaper than a human
// ₹15K-₹30K/mo) and surface in the AI Employee dashboard tab + Billing tab.
//
// Each role mirrors a real Indian MSME employee:
//   R1 Receptionist (₹999)        — front-desk, FAQs, appointments
//   R2 Salesperson (₹999)         — counter sales, upsell, lead qualification
//   R3 Customer Service (₹999)    — complaints, escalations, follow-ups
//   R4 Inventory Manager (₹999)   — stock, reorder, expiry
//   R5 Marketer (₹1,499)          — broadcasts, festival campaigns, daily specials
//   R6 Back-Office Assistant (₹1,499) — reports, reminders, data entry, docs
//   R7 Personal Assistant to Owner (₹1,999) — briefings, insights, NL commands
//
// Autonomy tiers (used in the AI Employee dashboard + Approvals queue):
//   0 = full_auto (acts without asking)
//   1 = notify (acts + notifies owner)
//   2 = approve (waits for owner approval — default for most outbound actions)
//   3 = must_act (owner must execute manually)
//
// This constant is the canonical source of truth — `src/lib/ai-employee-roles.ts`
// imports nothing from here, but the two should stay in sync. Update both together.
export interface AiEmployeeRole {
  id: string
  name: string
  monthlyFee: number
  description: string
  industries: string[]
  autonomyTier: number          // 0-3
  capabilities: string[]
}

export const AI_EMPLOYEE_ROLES: AiEmployeeRole[] = [
  {
    id: "R1",
    name: "Receptionist",
    monthlyFee: 999,
    description:
      "Greets every WhatsApp/web chat, answers FAQs 24x7, books appointments/reservations, captures leads — like a front-desk receptionist.",
    industries: [
      "real_estate", "electronics", "auto_service", "travel", "agency", "msme",
    ],
    autonomyTier: 0,
    capabilities: [
      "24x7 chat coverage",
      "FAQ automation",
      "Lead capture",
      "Appointment booking",
      "Reservation handling",
    ],
  },
  {
    id: "R2",
    name: "Salesperson",
    monthlyFee: 999,
    description:
      "Recommends products, upsells, qualifies leads, follows up on warm leads — like a counter salesperson who knows the catalogue.",
    industries: [
      "retail", "electronics", "restaurant", "salon",
      "real_estate", "travel", "agency", "medical_store", "msme",
    ],
    autonomyTier: 2,
    capabilities: [
      "Product recommendations",
      "Upsell prompts",
      "Lead qualification",
      "Cross-sell suggestions",
      "Personalised offers",
    ],
  },
  {
    id: "R3",
    name: "Customer Service",
    monthlyFee: 999,
    description:
      "Handles post-sale queries, complaints, escalations, follow-ups, satisfaction surveys — like a customer-care agent.",
    industries: [
      "electronics", "auto_service", "restaurant", "medical_store",
    ],
    autonomyTier: 1,
    capabilities: [
      "Complaint triage",
      "Order status",
      "Escalation routing",
      "Refund/exchange handling",
      "CSAT survey trigger",
      "Follow-up messages",
    ],
  },
  {
    id: "R4",
    name: "Inventory Manager",
    monthlyFee: 999,
    description:
      "Tracks stock levels, reorders, expiry dates, low-stock alerts — like a stock-keeper with a clipboard.",
    industries: [
      "medical_store", "electronics", "retail", "restaurant",
      "auto_service", "salon",
    ],
    autonomyTier: 0,
    capabilities: [
      "Stock alerts",
      "Reorder suggestions",
      "Expiry tracking",
      "Low-stock notifications",
      "Fast-mover identification",
    ],
  },
  {
    id: "R5",
    name: "Marketer",
    monthlyFee: 1499,
    description:
      "Plans broadcasts, festival campaigns, daily specials, segmented promos — like a marketing manager with a calendar.",
    industries: [
      "restaurant", "medical_store", "retail", "salon",
      "electronics", "travel", "agency", "real_estate", "msme",
    ],
    autonomyTier: 2,
    capabilities: [
      "Festival calendar campaigns",
      "Broadcast copy generation",
      "Daily special announcements",
      "Audience segmentation",
      "A/B message variations",
      "Promo scheduling",
    ],
  },
  {
    id: "R6",
    name: "Back-Office Assistant",
    monthlyFee: 1499,
    description:
      "Generates reports, sends reminders, does data entry, manages documents — like a back-office clerk.",
    industries: [
      "electronics", "auto_service", "travel", "agency",
    ],
    autonomyTier: 1,
    capabilities: [
      "Daily reports",
      "Reminder dispatch",
      "Data entry automation",
      "Document management",
      "GST/Voice report prep",
      "Staff schedule tracking",
    ],
  },
  {
    id: "R7",
    name: "Personal Assistant to Owner",
    monthlyFee: 1999,
    description:
      "Daily briefings, insights, alerts, NL command execution, growth recommendations — like a Chief of Staff for the owner.",
    industries: [
      "salon", "real_estate", "electronics", "auto_service",
      "travel", "agency",
    ],
    autonomyTier: 2,
    capabilities: [
      "Daily briefings",
      "Smart insights",
      "Owner command parsing",
      "Growth recommendations",
      "Anomaly alerts",
      "Competitor scan",
    ],
  },
]

// Helper: total monthly fee if all 7 roles are active (max plan)
export const AI_EMPLOYEE_MAX_MONTHLY = AI_EMPLOYEE_ROLES.reduce(
  (sum, r) => sum + r.monthlyFee,
  0
) // ₹9,992

// Helper: get roles recommended for a given industry
export function getRolesForIndustry(businessType: string): AiEmployeeRole[] {
  return AI_EMPLOYEE_ROLES.filter((r) => r.industries.includes(businessType))
}

// ─── AI Employee Tiered Plans (Prompt P08 — Revenue Model + Pricing) ──────────
// 4 tiered capability plans that bundle subsets of the 7 AI Employee roles
// (R1-R7) with channel access + proactive features + usage limits. These sit
// alongside the existing 5 PLANS (student/starter/growth/professional/business)
// which remain the chatbot-only pricing ladder.
//
// Tier ladder (₹/month):
//   ai_chatbot   ₹999    — chatbot-only tier (basic RAG + 1 channel)
//   ai_assistant ₹1,999  — adds proactive reminders + insights + 2 channels + 3 roles
//   ai_employee  ₹3,999  — full proactive AI + 3 channels + all 7 roles + broadcasts + campaigns
//   ai_workforce ₹7,999  — multi-bot + white-label + API + unlimited + dedicated support
//
// The 4 tiers re-use the existing Subscription model (plan field stores the
// tier id) and the existing AiEmployeeRoleConfig model for role activation
// gating. The billing/subscription route auto-activates/deactivates roles on
// tier change so the owner only pays for the roles in their tier.
export type AiEmployeeTierId =
  | "ai_chatbot"
  | "ai_assistant"
  | "ai_employee"
  | "ai_workforce"

export interface AiEmployeeTier {
  id: AiEmployeeTierId
  name: string
  tagline: string
  monthly: number          // INR / month
  annual: number           // INR / year (2 months free)
  includedRoles: string[]  // subset of R1-R7 included in base price
  queryLimit: number       // queries / month (0 = unlimited)
  documentLimit: number    // document pages / month (0 = unlimited)
  channelLimit: number     // 1 = website, 2 = +WhatsApp, 3 = +Instagram, etc.
  maxChatbots: number      // 0 = unlimited
  proactive: {
    recommendations: boolean
    broadcasts: boolean
    reminders: boolean
    insights: boolean
    campaigns: boolean      // multi-step sequence campaigns
  }
  apiAccess: boolean
  whiteLabel: boolean
  dedicatedSupport: boolean
  broadcastLimit: number    // broadcasts / month (0 = unlimited)
  contentGenLimit: number   // AI content generations / month (0 = unlimited)
  storageLimitMb: number    // total document storage in MB (0 = unlimited)
  features: string[]
  popular?: boolean
  // Phase 9: Admin Console — new plan limits
  // teamSeatsLimit — TOTAL active teammate seats (incl. owner). 0 = unlimited.
  // aiUsageLimit   — total LLM calls / month (chatbot + AI agent + internal
  //                  assistant + content gen). 0 = unlimited. The actual gate
  //                  is in src/lib/usage-service-v2.ts:checkAiUsageLimit().
  teamSeatsLimit: number
  aiUsageLimit: number
  // P3 Phase 2: ASSET promotion free send limit / month (for the followers
  // + past inquirers audiences — paid targeted audiences in Phase 3 are
  // billed separately via the wallet). 0 = unlimited.
  assetPromoSendLimit: number
}

export const AI_EMPLOYEE_TIERS: Record<AiEmployeeTierId, AiEmployeeTier> = {
  ai_chatbot: {
    id: "ai_chatbot",
    name: "AI Chatbot",
    tagline: "Basic chatbot with RAG — single website channel",
    monthly: 999,
    annual: 9999,
    includedRoles: ["R1"],
    queryLimit: 1000,
    documentLimit: 50,
    channelLimit: 1,
    maxChatbots: 1,
    proactive: {
      recommendations: false,
      broadcasts: false,
      reminders: false,
      insights: false,
      campaigns: false,
    },
    apiAccess: false,
    whiteLabel: false,
    dedicatedSupport: false,
    broadcastLimit: 0,
    contentGenLimit: 10,
    storageLimitMb: 100,
    teamSeatsLimit: 1,
    aiUsageLimit: 1500,
    assetPromoSendLimit: 200,
    features: [
      "1 chatbot",
      "1,000 queries / month",
      "Website channel only",
      "50-page document upload",
      "100 MB storage",
      "Basic RAG (knowledge-base Q&A)",
      "R1 Receptionist included",
    ],
  },
  ai_assistant: {
    id: "ai_assistant",
    name: "AI Assistant",
    tagline: "Adds proactive reminders + insights + 3 AI Employee roles",
    monthly: 1999,
    annual: 19999,
    includedRoles: ["R1", "R3", "R6"],
    queryLimit: 5000,
    documentLimit: 200,
    channelLimit: 2,
    maxChatbots: 2,
    proactive: {
      recommendations: true,
      broadcasts: false,
      reminders: true,
      insights: true,
      campaigns: false,
    },
    apiAccess: false,
    whiteLabel: false,
    dedicatedSupport: false,
    broadcastLimit: 50,
    contentGenLimit: 100,
    storageLimitMb: 500,
    teamSeatsLimit: 3,
    aiUsageLimit: 7500,
    assetPromoSendLimit: 1000,
    features: [
      "2 chatbots",
      "5,000 queries / month",
      "Website + WhatsApp channels",
      "200-page document upload",
      "500 MB storage",
      "Proactive reminders + insights + recommendations",
      "3 AI Employee roles: Receptionist, Customer Service, Back-Office",
      "50 broadcasts / month",
    ],
    popular: true,
  },
  ai_employee: {
    id: "ai_employee",
    name: "AI Employee",
    tagline: "Full proactive AI + all 7 roles + broadcasts + campaigns",
    monthly: 3999,
    annual: 39999,
    includedRoles: ["R1", "R2", "R3", "R4", "R5", "R6", "R7"],
    queryLimit: 20000,
    documentLimit: 1000,
    channelLimit: 3,
    maxChatbots: 5,
    proactive: {
      recommendations: true,
      broadcasts: true,
      reminders: true,
      insights: true,
      campaigns: true,
    },
    apiAccess: false,
    whiteLabel: false,
    dedicatedSupport: false,
    broadcastLimit: 500,
    contentGenLimit: 500,
    storageLimitMb: 5000,
    teamSeatsLimit: 5,
    aiUsageLimit: 30000,
    assetPromoSendLimit: 5000,
    features: [
      "5 chatbots",
      "20,000 queries / month",
      "Website + WhatsApp + Instagram channels",
      "1,000-page document upload",
      "5 GB storage",
      "All 7 AI Employee roles included",
      "Proactive broadcasts + reminders + insights + campaigns",
      "Multi-step campaign sequences",
      "500 broadcasts / month",
    ],
  },
  ai_workforce: {
    id: "ai_workforce",
    name: "AI Workforce",
    tagline: "Multi-bot + white-label + API access + dedicated support",
    monthly: 7999,
    annual: 79999,
    includedRoles: ["R1", "R2", "R3", "R4", "R5", "R6", "R7"],
    queryLimit: 0,             // unlimited
    documentLimit: 0,          // unlimited
    channelLimit: 5,
    maxChatbots: 0,             // unlimited
    proactive: {
      recommendations: true,
      broadcasts: true,
      reminders: true,
      insights: true,
      campaigns: true,
    },
    apiAccess: true,
    whiteLabel: true,
    dedicatedSupport: true,
    broadcastLimit: 0,          // unlimited
    contentGenLimit: 0,         // unlimited
    storageLimitMb: 0,          // unlimited
    teamSeatsLimit: 20,
    aiUsageLimit: 0,             // unlimited
    assetPromoSendLimit: 10000,
    features: [
      "Unlimited chatbots",
      "Unlimited queries",
      "All channels (Website + WhatsApp + Instagram + SMS + Email)",
      "Unlimited document uploads + storage",
      "All 7 AI Employee roles included",
      "Unlimited broadcasts + campaigns",
      "White-label dashboard (your branding)",
      "Full REST API access",
      "Dedicated account manager + SLA",
      "Priority 24x7 support",
    ],
  },
}

export const AI_EMPLOYEE_TIER_LIST: AiEmployeeTier[] = [
  AI_EMPLOYEE_TIERS.ai_chatbot,
  AI_EMPLOYEE_TIERS.ai_assistant,
  AI_EMPLOYEE_TIERS.ai_employee,
  AI_EMPLOYEE_TIERS.ai_workforce,
]

// Helper: is the given plan tier an AI Employee tier (vs a chatbot-only PLANS tier)?
export function isAiEmployeeTier(tierId: string): tierId is AiEmployeeTierId {
  return tierId in AI_EMPLOYEE_TIERS
}

// Helper: look up an AI Employee tier by id (returns undefined for chatbot-only tiers)
export function getAiEmployeeTier(tierId: string): AiEmployeeTier | undefined {
  return isAiEmployeeTier(tierId) ? AI_EMPLOYEE_TIERS[tierId] : undefined
}

// ─── Usage-Based Add-ons (Prompt P08) ─────────────────────────────────────────
// Per-unit pricing for usage that exceeds the plan / tier limits. Charged on
// the next invoice cycle. Numbers below are in INR.
//
// Usage tracking is implemented in src/lib/usage-tracker.ts. The billing tab
// surfaces the projected overage cost in the monthly cost breakdown so the
// owner can upgrade before they're billed.
export interface UsageAddon {
  id: string
  name: string
  description: string
  unit: string               // "message" | "generation" | "query" | "GB-month"
  pricePerUnit: number      // INR
  // metric key the usage-tracker stores — used by getUsageSummary to compute overage
  metric: "broadcasts" | "content_generation" | "voice_queries" | "storage_mb"
}

export const USAGE_ADDONS: UsageAddon[] = [
  {
    id: "extra_broadcasts",
    name: "Extra Broadcasts",
    description: "WhatsApp/SMS broadcast messages beyond your plan limit",
    unit: "message",
    pricePerUnit: 0.5,
    metric: "broadcasts",
  },
  {
    id: "ai_content_generation",
    name: "AI Content Generation",
    description: "AI-generated broadcast copy, recommendations, insights beyond plan limit",
    unit: "generation",
    pricePerUnit: 2,
    metric: "content_generation",
  },
  {
    id: "voice_queries",
    name: "Voice Queries (future)",
    description: "Voice-based customer queries via WhatsApp / IVR (future capability)",
    unit: "query",
    pricePerUnit: 1,
    metric: "voice_queries",
  },
  {
    id: "extra_storage",
    name: "Extra Storage",
    description: "Document storage beyond your plan limit",
    unit: "GB-month",
    pricePerUnit: 100,
    metric: "storage_mb",
  },
]

// Helper: lookup addon by id
export function getUsageAddon(id: string): UsageAddon | undefined {
  return USAGE_ADDONS.find((a) => a.id === id)
}

// Helper: get the addon that maps to a given usage metric
export function getAddonForMetric(metric: UsageAddon["metric"]): UsageAddon | undefined {
  return USAGE_ADDONS.find((a) => a.metric === metric)
}

// Helper: compute the overage cost for a metric given used vs limit.
// Returns 0 if within limit. Returns 0 if there's no matching addon (defensive).
export function computeOverageCost(
  metric: UsageAddon["metric"],
  used: number,
  limit: number,
): number {
  if (limit <= 0 || used <= limit) return 0
  const addon = getAddonForMetric(metric)
  if (!addon) return 0
  const over = used - limit
  // storage_mb addon is priced per GB-month → convert MB over to GB
  if (metric === "storage_mb") {
    const overGb = over / 1024
    return Math.ceil(overGb * addon.pricePerUnit)
  }
  return Math.ceil(over * addon.pricePerUnit)
}
