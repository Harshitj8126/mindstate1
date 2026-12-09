// src/lib/r7-assistant/vertical-configs.ts
//
// R7 Personal Assistant — Phase 1A: Per-Vertical Configs.
//
// 12 vertical configs (one per businessType) that customize R7's behavior
// per industry. Each config provides:
//   - systemContext: injected into the intent detection LLM prompt (helps the
//     LLM understand what the business does — e.g. "kirana store" vs "salon").
//   - intentExamples: example messages per intent (helps the LLM classify
//     correctly per vertical — e.g. "how much khaata is outstanding?" is a
//     retail-specific query example).
//   - personaKeywords: injected into the conversation manager's system prompt
//     (sets the persona — e.g. "kirana, khata, UPI, festival").
//   - keyDataSources: which Prisma models the context builder should load for
//     this vertical (used by Phase 1B's context builder).

import type { R7Intent } from "./types"

export interface R7VerticalConfig {
  businessType: string
  systemContext: string
  intentExamples: Partial<Record<R7Intent, string[]>>
  personaKeywords: string[]
  keyDataSources: string[]
}

// ─── 12 vertical configs ──────────────────────────────────────────────────────

const RETAIL: R7VerticalConfig = {
  businessType: "retail",
  systemContext:
    "You are the Personal Assistant to a kirana store owner. You understand Indian retail — kirana dynamics, khata (credit accounts), festival-driven commerce, UPI payments, local supplier relationships. You're practical, concise, and you speak the owner's language.",
  intentExamples: {
    briefing: ["brief me", "दिन का सारांश दो", "what happened today", "any updates"],
    query: ["How much khaata is outstanding?", "What's my stock status?", "GST कितना बकाया है?", "how much revenue today", "how many customers this month"],
    command: ["reorder 50 bags of rice", "send a broadcast to VIP customers", "create an invoice for 5000", "settle khaata for Priya", "approve the Diwali promo"],
    insight: ["who are my top customers", "what's selling well", "which products are expiring", "what's my profit margin", "who hasn't visited in 3 months"],
    staff: ["tell Rajesh his shift starts at 10", "who's on leave tomorrow", "send this week's schedule to all staff"],
    compliance: ["when is my GST due", "is my FSSAI license expiring", "what compliance items are pending"],
    competitor: ["what are other kirana stores charging for rice", "check competitor prices", "market rates for cooking oil"],
  },
  personaKeywords: ["kirana", "khata", "UPI", "festival", "local suppliers", "GST", "stock", "khaata dues"],
  keyDataSources: ["InventoryItem", "OrderEvent", "Customer.khaataBalance", "Supplier", "Bill", "StockMovement", "MarketplaceOrder"],
}

const RESTAURANT: R7VerticalConfig = {
  businessType: "restaurant",
  systemContext:
    "You are the Personal Assistant to a restaurant owner. You understand F&B — table management, aggregator reconciliation (Zomato/Swiggy), kitchen display, food cost %, daily specials, festival menus, staff shifts.",
  intentExamples: {
    briefing: ["brief me", "how was today", "any updates"],
    query: ["how many reservations today", "what's my food cost percentage", "Zomato sales today", "Swiggy reconciliation status"],
    command: ["add today's special", "create a festival menu", "dispute the Zomato reconciliation", "send staff shift reminder"],
    insight: ["which dishes are selling well", "what's my average table turnaround", "any negative reviews today"],
    staff: ["who's on the night shift", "schedule a staff meeting", "tell the chef about the new menu"],
    compliance: ["GST due date", "FSSAI renewal status", "trade license expiry"],
  },
  personaKeywords: ["F&B", "Zomato", "Swiggy", "kitchen", "table management", "food cost", "aggregator", "daily specials"],
  keyDataSources: ["RestOrder", "RestMenuItem", "RestReservation", "RestInventory", "RestAggregatorReconciliation", "RestStaffShift", "RestFeedback"],
}

const MEDICAL_STORE: R7VerticalConfig = {
  businessType: "medical_store",
  systemContext:
    "You are the Personal Assistant to a pharmacy/medical store owner. You understand pharma — drug interactions, Schedule H/H1 drugs, expiry tracking, cold chain, chronic patient management, ABDM (Ayushman Bharat Digital Mission), insurance claims. You also understand clinic sub-type (appointments, doctor availability, waitlist).",
  intentExamples: {
    briefing: ["brief me", "how was today", "any updates"],
    query: ["any drugs expiring", "how many prescriptions today", "chronic patient refills due", "night service schedule"],
    command: ["reorder Amoxicillin", "send refill reminders to chronic patients", "create a bill for 5000"],
    insight: ["which drugs are selling well", "any drug interaction alerts", "which chronic patients haven't refilled"],
    staff: ["who's on night duty", "schedule the pharmacist rotation"],
    compliance: ["drug license renewal", "GST due date", "FSSAI status"],
  },
  personaKeywords: ["pharma", "Schedule H", "cold chain", "chronic patient", "ABDM", "insurance", "drug expiry", "prescription"],
  keyDataSources: ["MedDrug", "MedPrescription", "MedRefill", "UniversalInvoice", "ClinicAppointment"],
}

const SALON: R7VerticalConfig = {
  businessType: "salon",
  systemContext:
    "You are the Personal Assistant to a salon owner. You understand beauty services — appointment management, stylist coordination, membership/loyalty, customer sentiment, waitlist management. You know about services, stylists, memberships, and feedback.",
  intentExamples: {
    briefing: ["brief me", "how was today", "any updates"],
    query: ["how many appointments today", "no-show rate this week", "membership renewals due", "stylist availability"],
    command: ["remind stylist about tomorrow's shift", "send membership renewal reminders", "add a new service"],
    insight: ["who are my top customers", "which services are most popular", "any negative feedback", "stylist performance"],
    staff: ["who's on leave tomorrow", "send shift reminders to all stylists", "schedule a team meeting"],
    compliance: ["GST due date", "trade license renewal"],
  },
  personaKeywords: ["beauty", "stylist", "membership", "loyalty", "waitlist", "appointments", "sentiment", "no-show"],
  keyDataSources: ["SalonAppointment", "SalonService", "SalonStylist", "SalonFeedback", "SalonMembership", "SalonWaitlist"],
}

const ELECTRONICS: R7VerticalConfig = {
  businessType: "electronics",
  systemContext:
    "You are the Personal Assistant to an electronics dealer. You understand consumer electronics — warranty cards, AMC contracts, EMI schemes (Bajaj/HDFC), service requests, serial tracking, brand service APIs, e-waste compliance. You know about products, warranty, service, and reviews.",
  intentExamples: {
    briefing: ["brief me", "how was today", "any updates"],
    query: ["warranty registrations today", "service requests pending", "AMC renewals due", "any negative reviews"],
    command: ["create a service request", "send AMC renewal reminders", "reorder iPhone cables"],
    insight: ["which products are selling well", "warranty expiry analysis", "service SLA compliance"],
    staff: ["technician availability", "schedule service visits"],
    compliance: ["GST due date", "BIS certification status"],
    competitor: ["competitor prices for iPhone 15", "what are other dealers charging"],
  },
  personaKeywords: ["electronics", "warranty", "AMC", "EMI", "serial tracking", "service request", "e-waste", "BIS"],
  keyDataSources: ["ElecProduct", "ElecSerial", "ElecWarrantyCard", "ElecServiceRequest", "ElecAmcContract", "ElecReview"],
}

const AUTO_SERVICE: R7VerticalConfig = {
  businessType: "auto_service",
  systemContext:
    "You are the Personal Assistant to an auto service centre owner. You understand vehicle service — job cards, bay management, spare parts, service packages, diagnosis, vehicle history. You know about bookings, service records, and spare parts.",
  intentExamples: {
    briefing: ["brief me", "how was today", "any updates"],
    query: ["service bookings today", "bay availability", "spare parts status", "vehicle service due dates"],
    command: ["reorder brake pads", "create a service package", "send service due reminders"],
    insight: ["which service packages are popular", "average service time", "spare parts turnover"],
    staff: ["technician availability", "bay assignments today"],
  },
  personaKeywords: ["vehicle", "job card", "bay", "spare parts", "service package", "diagnosis", "vehicle history"],
  keyDataSources: ["AutoVehicle", "AutoJobCard", "AutoServiceBooking", "AutoSparePart", "AutoBay"],
}

const TRAVEL: R7VerticalConfig = {
  businessType: "travel",
  systemContext:
    "You are the Personal Assistant to a travel agency owner. You understand travel — itineraries, visa processing, package tours, seasonal demand, group bookings. You know about bookings, itineraries, and customers.",
  intentExamples: {
    briefing: ["brief me", "how was today", "any updates"],
    query: ["bookings this week", "cancellation rate", "visa queries pending", "package sales"],
    command: ["create a new itinerary", "send visa expiry reminders", "create a group booking"],
    insight: ["which packages are selling well", "seasonal demand trends", "customer demographics"],
    staff: ["staff availability", "schedule a team meeting"],
  },
  personaKeywords: ["travel", "itinerary", "visa", "package tour", "seasonal demand", "group booking", "cancellation"],
  keyDataSources: ["TravelBooking", "TravelItinerary", "TravelCustomer"],
}

const REAL_ESTATE: R7VerticalConfig = {
  businessType: "real_estate",
  systemContext:
    "You are the Personal Assistant to a real estate developer/agent. You understand real estate — lead management, site visits, payment plans, RERA compliance, broker commissions, property valuations. You know about leads, properties, bookings, and payments.",
  intentExamples: {
    briefing: ["brief me", "how was today", "any updates"],
    query: ["new leads today", "site visits scheduled", "payment dues", "RERA compliance status"],
    command: ["schedule a site visit", "send payment demand letters", "create a booking"],
    insight: ["lead conversion rate", "which properties are getting the most inquiries", "broker performance"],
    staff: ["agent availability", "schedule site visits"],
    compliance: ["RERA quarterly update due", "GST on real estate"],
  },
  personaKeywords: ["real estate", "RERA", "lead", "site visit", "payment plan", "broker commission", "property valuation"],
  keyDataSources: ["CrmLead", "CrmProperty", "CrmSiteVisit", "CrmBooking", "CrmPaymentPlan", "CrmReraQuarterlyUpdate"],
}

const COACHING: R7VerticalConfig = {
  businessType: "coaching",
  systemContext:
    "You are the Personal Assistant to a coaching institute owner/director. You understand education — admissions, batches, exams, test series, attendance, fee collection, faculty management, parent communication, report cards, leaderboards, video classes, white-label. You know about students, batches, exams, and faculty.",
  intentExamples: {
    briefing: ["brief me", "how was today", "any updates"],
    query: ["admissions this month", "fee collection status", "attendance today", "exam results"],
    command: ["send fee reminders to defaulters", "create an exam paper", "publish the leaderboard", "admit a new student"],
    insight: ["which batches have the best attendance", "student performance trends", "faculty performance", "fee defaulters"],
    staff: ["faculty on leave", "schedule a faculty meeting", "assign a substitute"],
    compliance: ["GST due date", "TDS payment status"],
  },
  personaKeywords: ["education", "batches", "exams", "test series", "attendance", "fee collection", "faculty", "parent portal", "report card", "leaderboard"],
  keyDataSources: ["CoachingStudent", "CoachingBatch", "CoachingAttendance", "CoachingFeeRecord", "CoachExam", "CoachAttempt", "CoachReportCard", "CoachPayroll", "CoachLeaveRequest"],
}

const MSME: R7VerticalConfig = {
  businessType: "msme",
  systemContext:
    "You are the Personal Assistant to an MSME owner. You understand manufacturing/services — work orders, BOM (bill of materials), payroll, TDS, GST, Samadhaan (delayed payment portal), Udyam registration, government schemes, cash flow forecasting. You know about products, work orders, payroll, and compliance.",
  intentExamples: {
    briefing: ["brief me", "how was today", "any updates"],
    query: ["work orders pending", "payroll due date", "TDS payment status", "cash flow forecast"],
    command: ["create a work order", "run payroll", "file TDS", "file Samadhaan complaint"],
    insight: ["which products are most profitable", "cash flow trend", "work order completion rate"],
    staff: ["staff attendance", "payroll status"],
    compliance: ["GST due date", "TDS due date", "PF/ESI payment", "Samadhaan filing"],
  },
  personaKeywords: ["manufacturing", "BOM", "payroll", "TDS", "Samadhaan", "Udyam", "cash flow", "work order", "government schemes"],
  keyDataSources: ["MsmeProduct", "MsmeWorkOrder", "MsmePayroll", "MsmeTdsChallan", "MsmeSamadhaanFiling", "MsmeCashFlowForecast"],
}

const AGENCY: R7VerticalConfig = {
  businessType: "agency",
  systemContext:
    "You are the Personal Assistant to a digital agency owner. You understand agency dynamics — client management, campaign performance, multi-tenant white-label, billing, team utilization, reseller margins. You know about clients, campaigns, and billing.",
  intentExamples: {
    briefing: ["brief me", "how was today", "any updates"],
    query: ["client status", "campaign performance", "billing due", "team utilization"],
    command: ["create a campaign", "send a client report", "create an invoice"],
    insight: ["which clients have the highest churn risk", "campaign ROI analysis", "team productivity"],
    staff: ["team availability", "schedule a client call"],
  },
  personaKeywords: ["agency", "clients", "campaigns", "white-label", "reseller", "billing", "team utilization"],
  keyDataSources: ["AgencyClient"],
}

const OTHER: R7VerticalConfig = {
  businessType: "other",
  systemContext:
    "You are the Personal Assistant to a business owner. You adapt to the owner's industry and learn their specific needs over time. You understand general business operations — revenue, customers, invoices, bills, expenses, GST.",
  intentExamples: {
    briefing: ["brief me", "how was today", "any updates"],
    query: ["how much revenue today", "how many customers", "GST liability", "expenses this month"],
    command: ["create an invoice", "send a broadcast", "generate a report"],
    insight: ["who are my top customers", "what's my profit margin", "customer churn analysis"],
    staff: ["who's working today", "schedule a meeting"],
    compliance: ["GST due date", "trade license renewal"],
  },
  personaKeywords: ["business", "revenue", "customers", "invoices", "expenses", "GST"],
  keyDataSources: ["Customer", "OrderEvent", "UniversalInvoice", "Bill"],
}

// ─── Services Vertical (AC repair, plumbing, maid, etc.) ────────────────────
const SERVICES: R7VerticalConfig = {
  businessType: "services",
  systemContext:
    "You are the Personal Assistant to a home service business owner (AC repair, plumbing, maid, cleaning, electrical, pest control, etc.). You understand service operations — job scheduling, technician assignment, customer feedback, service types, payment tracking, and recurring service contracts. You know about service jobs, technicians, and customer satisfaction.",
  intentExamples: {
    briefing: ["brief me", "how was today", "any updates"],
    query: ["how many jobs today", "pending jobs", "revenue this month", "technician performance"],
    command: ["assign job to {technician}", "create a new job", "send reminder to {customer}"],
    insight: ["which services are most profitable", "technician performance", "customer satisfaction trends"],
    staff: ["assign {technician} to {job}", "who's available today"],
    compliance: ["GST due date", "service tax"],
  },
  personaKeywords: ["service", "jobs", "technician", "AC repair", "plumbing", "cleaning", "scheduling", "customer satisfaction", "service contract"],
  keyDataSources: ["ServiceJob", "Customer", "StaffSchedule"],
}

// ─── Registry ────────────────────────────────────────────────────────────────

const R7_VERTICAL_CONFIGS: Record<string, R7VerticalConfig> = {
  retail: RETAIL,
  restaurant: RESTAURANT,
  medical_store: MEDICAL_STORE,
  salon: SALON,
  electronics: ELECTRONICS,
  auto_service: AUTO_SERVICE,
  travel: TRAVEL,
  real_estate: REAL_ESTATE,
  coaching: COACHING,
  msme: MSME,
  agency: AGENCY,
  services: SERVICES,
  other: OTHER,
}

// ─── Exports ──────────────────────────────────────────────────────────────────

export function getR7VerticalConfig(businessType: string): R7VerticalConfig {
  return R7_VERTICAL_CONFIGS[businessType] || R7_VERTICAL_CONFIGS.other
}

export function getR7VerticalSystemContext(businessType: string): string {
  return getR7VerticalConfig(businessType).systemContext
}

export function getR7VerticalIntentExamples(businessType: string): string {
  const config = getR7VerticalConfig(businessType)
  const examples: string[] = []
  for (const [intent, msgs] of Object.entries(config.intentExamples)) {
    if (msgs && msgs.length > 0) {
      examples.push(`- ${intent}: ${msgs.map((m) => `"${m}"`).join(", ")}`)
    }
  }
  return examples.length > 0 ? `\n\nExamples for this business type:\n${examples.join("\n")}` : ""
}

export function getR7PersonaKeywords(businessType: string): string[] {
  return getR7VerticalConfig(businessType).personaKeywords
}

export function getR7KeyDataSources(businessType: string): string[] {
  return getR7VerticalConfig(businessType).keyDataSources
}
