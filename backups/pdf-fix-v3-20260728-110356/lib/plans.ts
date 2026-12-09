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
    features: [
      "1 chatbot",
      "3,000 queries / month",
      "WhatsApp + Website widget",
      "Custom chatbot name & avatar",
      "50-page document uploads",
      "After-sales RAG",
      "Basic analytics dashboard",
    ],
    target: "Restaurant, medical store, coaching institute, retailer",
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

// ─── Business types ──────────────────────────────────────────────────────────
export const BUSINESS_TYPES = [
  { id: "restaurant", label: "Restaurant / Cloud Kitchen", icon: "UtensilsCrossed" },
  { id: "medical_store", label: "Medical Store / Pharmacy", icon: "Pill" },
  { id: "retail", label: "Retail / Kirana / Grocery", icon: "ShoppingBag" },
  { id: "coaching", label: "Coaching Institute / Tutor", icon: "GraduationCap" },
  { id: "salon", label: "Salon / Beauty Parlor", icon: "Scissors" },
  { id: "real_estate", label: "Real Estate Agent", icon: "Building2" },
  { id: "electronics", label: "Electronics / Appliance Dealer", icon: "Smartphone" },
  { id: "auto_service", label: "Auto Service Centre", icon: "Car" },
  { id: "travel", label: "Travel Agency", icon: "Plane" },
  { id: "agency", label: "Digital Agency / Freelancer", icon: "Briefcase" },
] as const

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
