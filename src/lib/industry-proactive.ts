// Industry-Specific Proactive Actions (Prompt P06).
//
// The proactive AI infrastructure (P02) — proactive-ai.ts, broadcast-service.ts,
// reminder-engine.ts, scheduler.ts — is industry-agnostic. The reminder engine
// already creates default ReminderRules per industry. This module goes one step
// further: it defines *real, runnable* daily + weekly actions per industry,
// wires them into the scheduler, and exposes them via /api/v1/proactive/industry.
//
// For each of the 10 industries we declare:
//   - dailyActions   — concrete steps the AI runs each morning (or set time)
//   - weeklyActions  — Monday / month-end jobs
//   - broadcastTemplates — pre-built copy templates with {placeholders}
//   - recommendationPatterns — how the LLM recommendation engine is tuned
//
// `runIndustryDailyActions(tenantId, businessType?)` is the runtime entry
// point — it executes every dailyAction for the tenant's industry, creating
// real Broadcast rows, ReminderDispatch rows, AiActionProposals, and
// InsightReports so the owner sees concrete output in the dashboard.
//
// All actions are idempotent within a 24h window (we check for an existing
// dispatch / proposal / broadcast with the same dedup key before creating
// a new one) so the scheduler can fire every 5 min safely.

import { db } from "./db"
import { logEvent } from "./api-helpers"
import { generateContent, type ContentType } from "./proactive-ai"
import { createBroadcast } from "./broadcast-service"

// ─── Types ──────────────────────────────────────────────────────────────────
export type IndustryActionCategory =
  | "broadcast"
  | "reminder"
  | "insight"
  | "recommendation"
  | "followup"
  | "reorder"
  | "internal"

export interface IndustryActionStep {
  /** Unique action key, e.g. "restaurant.daily_special". */
  id: string
  /** Human-readable label. */
  name: string
  /** What the AI does, in one sentence. */
  description: string
  /** Cron pattern (informational — actual timing comes from the scheduler). */
  cronPattern: string
  /** Default hour-of-day (24h, IST) for documentation + UI. */
  defaultHour: number
  /** Approval tier — 0=auto, 1=notify, 2=approve, 3=must_act. */
  autonomyTier: 0 | 1 | 2 | 3
  category: IndustryActionCategory
  /** Sample message rendered for the UI preview. */
  templatePreview?: string
  /** Audience description (e.g. "All opted-in WhatsApp customers"). */
  audienceDescription?: string
}

export interface IndustryBroadcastTemplate {
  id: string
  name: string
  messageTemplate: string
  contentType: ContentType
  audienceType: "all" | "segment" | "individuals"
  audienceFilter?: Record<string, any>
  trigger: "manual" | "daily" | "weekly"
  description: string
}

export interface IndustryRecommendationPattern {
  id: string
  description: string
  signalFields: string[]
  logic: string
  exampleOutput: string
}

export interface IndustryProactiveConfig {
  industry: string
  label: string
  dailyActions: IndustryActionStep[]
  weeklyActions: IndustryActionStep[]
  broadcastTemplates: IndustryBroadcastTemplate[]
  recommendationPatterns: IndustryRecommendationPattern[]
}

export interface IndustryActionResult {
  actionId: string
  status: "ok" | "skipped" | "failed"
  reason?: string
  count?: number
  details?: any
}

export interface IndustryRunResult {
  industry: string
  ranAt: string
  daily: IndustryActionResult[]
  weekly: IndustryActionResult[]
}

// ─── Per-industry configurations ──────────────────────────────────────────────
// These are *static* declarations — pure data, no DB access. The runtime
// logic lives in runIndustryDailyActions() below.

const RESTAURANT_CONFIG: IndustryProactiveConfig = {
  industry: "restaurant",
  label: "Restaurant",
  dailyActions: [
    {
      id: "restaurant.daily_special",
      name: "Generate Today's Special broadcast",
      description:
        "Picks the menu item flagged isSpecial (or first available Main Course), generates appetising AI copy, creates a pending_approval Broadcast to all opted-in WhatsApp customers.",
      cronPattern: "0 11 * * *",
      defaultHour: 11,
      autonomyTier: 2,
      category: "broadcast",
      audienceDescription: "All opted-in WhatsApp customers",
      templatePreview:
        "Aaj ka special: Gajar ka Halwa ₹80. Slow-cooked for 6 hours. Order now — reply to this message.",
    },
    {
      id: "restaurant.check_sold_out",
      name: "Check sold-out items from Petpooja",
      description:
        "Syncs the latest Petpooja menu, lists items marked sold_out today, and creates an internal stock_alert AiActionProposal so the owner can update customers.",
      cronPattern: "0 11 * * *",
      defaultHour: 11,
      autonomyTier: 1,
      category: "internal",
      templatePreview:
        "Stock alert: Gajar ka Halwa + Butter Chicken are marked sold-out on Petpooja. Update menu or notify pending orders.",
    },
    {
      id: "restaurant.reservation_reminder",
      name: "Send reservation reminders (24h before)",
      description:
        "Scans RestReservation rows for tomorrow's bookings and creates a ReminderDispatch per reservation.",
      cronPattern: "0 10 * * *",
      defaultHour: 10,
      autonomyTier: 0,
      category: "reminder",
      templatePreview:
        "Hi {name}, reminder: your table for 4 at {businessName} is booked for tomorrow at 8 PM. Reply CONFIRM or CANCEL.",
    },
  ],
  weeklyActions: [
    {
      id: "restaurant.weekly_summary",
      name: "Generate weekly summary report",
      description: "Aggregates last 7 days of orders + revenue + top dish; stores as a weekly InsightReport.",
      cronPattern: "0 10 * * 1",
      defaultHour: 10,
      autonomyTier: 1,
      category: "insight",
      templatePreview:
        "Week recap — Test Restaurant: ₹45,200 from 87 orders. Top dish: Paneer Tikka (24 units). 3 at-risk customers need follow-up.",
    },
  ],
  broadcastTemplates: [
    {
      id: "restaurant.daily_special",
      name: "Today's Special",
      messageTemplate: "Aaj ka special: {itemName} ₹{price}. Order now — reply to this message.",
      contentType: "daily_special",
      audienceType: "all",
      trigger: "daily",
      description: "Push today's special dish to all WhatsApp customers at 11 AM.",
    },
    {
      id: "restaurant.festival",
      name: "Festival Greeting + Offer",
      messageTemplate:
        "Happy {festivalName} from {businessName}! {offer} till {validTill}. Visit us today.",
      contentType: "festival_greeting",
      audienceType: "all",
      trigger: "manual",
      description: "Festival greeting + discount offer broadcast.",
    },
    {
      id: "restaurant.birthday",
      name: "Birthday Wisher",
      messageTemplate:
        "Happy Birthday {name}! Show this message for a free dessert at {businessName}. 🎂",
      contentType: "birthday",
      audienceType: "individuals",
      audienceFilter: { phones: [] },
      trigger: "manual",
      description: "Personalised birthday wish with free dessert treat.",
    },
  ],
  recommendationPatterns: [
    {
      id: "restaurant.dow_dish_affinity",
      description: "Suggest dishes based on day-of-week + customer's dish affinity",
      signalFields: ["orderHistory.items", "orderHistory.createdAt (day-of-week)", "customer.segment"],
      logic:
        "For each customer, find their most-bought dish by day-of-week. If today is Friday and they usually order Biryani on Fridays, suggest Biryani + a complementary kebab combo.",
      exampleOutput:
        "Hi Rajesh, Friday Biryani combo with seekh kebab ₹299? Reply YES — we'll have it ready by 1 PM.",
    },
    {
      id: "restaurant.complementary_dish",
      description: "Suggest a complementary dish to the customer's most-bought item",
      signalFields: ["topItems", "unboughtProducts"],
      logic:
        "Pick the customer's #1 dish and pair it with the most-ordered complementary side from the menu they haven't bought.",
      exampleOutput:
        "Hi Priya, you usually order Paneer Tikka — try the Butter Naan combo ₹149 (you haven't tried it yet).",
    },
  ],
}

const MEDICAL_CONFIG: IndustryProactiveConfig = {
  industry: "medical_store",
  label: "Medical Store",
  dailyActions: [
    {
      id: "medical.refill_due_5d",
      name: "Check MedRefill due in 5 days",
      description:
        "Scans MedRefill rows where refillDate is within the next 5 days and status=pending. Creates a ReminderDispatch per patient (existing reminder rule covers this, but this action makes it explicit + logs the action).",
      cronPattern: "0 9 * * *",
      defaultHour: 9,
      autonomyTier: 0,
      category: "reminder",
      audienceDescription: "Patients with refills due in 5 days",
      templatePreview:
        "Hi {name}, your {drugName} refill is due in 5 days. Reply YES to confirm — we'll have it ready for pickup or home delivery.",
    },
    {
      id: "medical.expiring_drugs",
      name: "Check expiring drugs (15 days)",
      description:
        "Scans MedDrug rows where expiryDate is within 15 days. Creates an internal stock_alert AiActionProposal recommending clearance sale or supplier return.",
      cronPattern: "0 9 * * *",
      defaultHour: 9,
      autonomyTier: 1,
      category: "internal",
      templatePreview:
        "Internal alert: Crocin 500mg batch EXP2026 expires in 12 days. Plan clearance sale or return to supplier.",
    },
    {
      id: "medical.chronic_followup",
      name: "Send refill reminders to chronic patients (90-day follow-up)",
      description:
        "Scans Customers tagged chronic where lastVisitAt > 90 days ago. Creates a ReminderDispatch inviting them for a refill consultation.",
      cronPattern: "0 9 * * *",
      defaultHour: 9,
      autonomyTier: 0,
      category: "reminder",
      templatePreview:
        "Hi {name}, it's been 3 months since your last visit to {businessName}. Would you like to schedule a refill consultation?",
    },
  ],
  weeklyActions: [
    {
      id: "medical.weekly_summary",
      name: "Generate weekly summary report",
      description: "Aggregates 7-day sales + refill reminders sent + chronic-patient follow-ups.",
      cronPattern: "0 10 * * 1",
      defaultHour: 10,
      autonomyTier: 1,
      category: "insight",
    },
  ],
  broadcastTemplates: [
    {
      id: "medical.refill",
      name: "Refill Reminder",
      messageTemplate:
        "Hi {name}, your {drugName} refill is due. Pick up at your convenience — {businessName}.",
      contentType: "service_reminder",
      audienceType: "individuals",
      audienceFilter: { phones: [] },
      trigger: "daily",
      description: "Personalised refill reminder per patient.",
    },
    {
      id: "medical.flu_season",
      name: "Flu Season Awareness",
      messageTemplate:
        "Flu season is here! {businessName} has flu vaccines in stock. Walk in anytime this week — no appointment needed.",
      contentType: "promo",
      audienceType: "all",
      trigger: "manual",
      description: "Seasonal health broadcast — drives walk-ins.",
    },
  ],
  recommendationPatterns: [
    {
      id: "medical.chronic_refill",
      description: "Suggest based on chronic condition + refill due date",
      signalFields: ["customer.tags (chronic, diabetic, hypertensive)", "MedRefill.refillDate"],
      logic:
        "For chronic patients, suggest a refill of their maintenance medication 5 days before refillDate. For non-chronic, suggest a complementary OTC vitamin.",
      exampleOutput:
        "Hi Mr. Sharma, your Gluconorm refill is due in 5 days. Would you like us to keep it ready? Reply YES.",
    },
  ],
}

const ELECTRONICS_CONFIG: IndustryProactiveConfig = {
  industry: "electronics",
  label: "Electronics Store",
  dailyActions: [
    {
      id: "electronics.warranty_30d",
      name: "Check warranty expiring in 30 days",
      description:
        "Scans ElecSale rows where warrantyEndDate is within 30 days. Creates an AiActionProposal (proposalType=upsell) per sale with an extended-warranty offer.",
      cronPattern: "0 10 * * *",
      defaultHour: 10,
      autonomyTier: 2,
      category: "followup",
      audienceDescription: "Customers whose warranty ends in 30 days",
      templatePreview:
        "Hi {name}, your {productName} warranty expires in 30 days. Extend it for just ₹{price} — protect your device another year. Reply YES.",
    },
    {
      id: "electronics.annual_service",
      name: "Annual service check reminders",
      description:
        "For ElecSale rows where warrantyEndDate is within 7 days (i.e. almost a year old), create a ReminderDispatch offering a free health-check.",
      cronPattern: "0 10 * * *",
      defaultHour: 10,
      autonomyTier: 0,
      category: "reminder",
      templatePreview:
        "Hi {name}, it's been almost a year since you bought {productName}. Book a free health-check at {businessName}. Reply YES.",
    },
  ],
  weeklyActions: [
    {
      id: "electronics.weekly_summary",
      name: "Weekly sales + service summary",
      description: "Aggregates weekly sales + service requests + warranty renewals.",
      cronPattern: "0 10 * * 1",
      defaultHour: 10,
      autonomyTier: 1,
      category: "insight",
    },
  ],
  broadcastTemplates: [
    {
      id: "electronics.warranty_extension",
      name: "Warranty Extension Offer",
      messageTemplate:
        "Hi {name}, your {productName} warranty expires in 30 days. Extend it for ₹{price}. Reply YES to confirm.",
      contentType: "service_reminder",
      audienceType: "individuals",
      audienceFilter: { phones: [] },
      trigger: "daily",
      description: "Personalised warranty extension upsell.",
    },
    {
      id: "electronics.new_arrival",
      name: "New Arrival Announcement",
      messageTemplate:
        "Just landed at {businessName}: {productName} at ₹{price}. Trade-in your old device for an extra ₹2,000 off. Visit us today!",
      contentType: "promo",
      audienceType: "all",
      trigger: "manual",
      description: "New product arrival broadcast with trade-in offer.",
    },
  ],
  recommendationPatterns: [
    {
      id: "electronics.accessory_pairing",
      description: "Suggest an accessory for a recently-purchased product",
      signalFields: ["ElecSale.saleDate (<30 days)", "ElecProduct.category"],
      logic:
        "For customers who bought a phone in the last 30 days, suggest a screen guard + case combo. For TV buyers, suggest a soundbar.",
      exampleOutput:
        "Hi Anita, you bought a Samsung TV last month — pair it with our HW-Q600 soundbar at ₹14,999 (15% off this week).",
    },
  ],
}

const SALON_CONFIG: IndustryProactiveConfig = {
  industry: "salon",
  label: "Salon & Beauty",
  dailyActions: [
    {
      id: "salon.appointment_24h",
      name: "Send appointment reminders (24h before)",
      description:
        "Scans SalonAppointment rows scheduled for tomorrow (status=booked). Creates a ReminderDispatch per appointment with stylist + time details.",
      cronPattern: "0 9 * * *",
      defaultHour: 9,
      autonomyTier: 0,
      category: "reminder",
      audienceDescription: "Customers with appointments tomorrow",
      templatePreview:
        "Hi {name}, reminder: your {serviceName} appointment with {stylistName} is tomorrow at {appointmentTime}. Reply YES to confirm or CANCEL to reschedule.",
    },
    {
      id: "salon.quarterly_visit",
      name: "Quarterly visit reminder (90 days no-visit)",
      description:
        "Scans Customers where lastVisitAt > 90 days ago. Creates a ReminderDispatch inviting them back.",
      cronPattern: "0 9 * * *",
      defaultHour: 9,
      autonomyTier: 0,
      category: "reminder",
      templatePreview:
        "Hi {name}, time for your quarterly {businessName} visit? Reply YES to book your slot.",
    },
  ],
  weeklyActions: [
    {
      id: "salon.weekly_summary",
      name: "Weekly bookings + revenue summary",
      description: "Aggregates weekly appointments + stylist utilisation + revenue.",
      cronPattern: "0 10 * * 1",
      defaultHour: 10,
      autonomyTier: 1,
      category: "insight",
    },
  ],
  broadcastTemplates: [
    {
      id: "salon.bridal_package",
      name: "Bridal Package Promo",
      messageTemplate:
        "Bridal season special at {businessName}! Full bridal package — mehndi, hair, makeup, sari drape — at ₹15,999. Book a free trial. Reply BRIDAL.",
      contentType: "promo",
      audienceType: "all",
      trigger: "manual",
      description: "Seasonal bridal package broadcast.",
    },
    {
      id: "salon.festival_offer",
      name: "Festival Glam Offer",
      messageTemplate:
        "Get festival-ready at {businessName}! {offer} on all facial + hair services till {validTill}. Book now — slots filling fast.",
      contentType: "festival_greeting",
      audienceType: "all",
      trigger: "manual",
      description: "Festival beauty services broadcast.",
    },
  ],
  recommendationPatterns: [
    {
      id: "salon.complementary_service",
      description: "Suggest a complementary service after haircut",
      signalFields: ["SalonAppointment.serviceId", "SalonAppointment.createdAt"],
      logic:
        "If a customer booked a haircut in the last 14 days, suggest a facial or hair-spa as a complementary service. For bridal customers, suggest pre-bridal glow package.",
      exampleOutput:
        "Hi Riya, your last haircut was 2 weeks ago — pair it with our hair spa ₹999 this week (15% off).",
    },
  ],
}

// AGENCY_CONFIG is declared further below with the full dailyActions/weeklyActions
// — left as a placeholder removed in Wave 1 to avoid a duplicate-declaration
// parse error.

const REAL_ESTATE_CONFIG: IndustryProactiveConfig = {
  industry: "real_estate",
  label: "Real Estate",
  dailyActions: [
    {
      id: "real_estate.hot_leads",
      name: "Check leads with qualificationScore > 55",
      description:
        "Scans CrmLead rows where qualificationScore > 55 and status in (new, contacted, qualified). Creates an AiActionProposal (proposalType=followup) per lead.",
      cronPattern: "0 10 * * *",
      defaultHour: 10,
      autonomyTier: 2,
      category: "followup",
      audienceDescription: "Hot leads (score > 55)",
      templatePreview:
        "Hi {name}, just following up on your interest in {propertyName} at {location}. Shall I share more details or schedule a site visit?",
    },
    {
      id: "real_estate.site_visit_24h",
      name: "Site visit reminders (24h before)",
      description:
        "For CrmSiteVisit rows scheduled for tomorrow (status=scheduled), create a ReminderDispatch per visit.",
      cronPattern: "0 10 * * *",
      defaultHour: 10,
      autonomyTier: 0,
      category: "reminder",
      templatePreview:
        "Hi {name}, reminder: your site visit for {propertyName} at {location} is tomorrow at {visitTime}. Reply YES to confirm.",
    },
  ],
  weeklyActions: [
    {
      id: "real_estate.weekly_pipeline",
      name: "Weekly pipeline summary",
      description: "Aggregates new leads + site visits + closed deals per agent.",
      cronPattern: "0 10 * * 1",
      defaultHour: 10,
      autonomyTier: 1,
      category: "insight",
    },
  ],
  broadcastTemplates: [
    {
      id: "real_estate.new_project",
      name: "New Project Launch",
      messageTemplate:
        "New project alert! {propertyName} at {location}, {configuration} starting ₹{price}. Pre-launch offer till {validTill}. Reply SITE to book a visit.",
      contentType: "promo",
      audienceType: "all",
      trigger: "manual",
      description: "New project launch broadcast with pre-launch offer.",
    },
    {
      id: "real_estate.price_drop",
      name: "Price Drop Alert",
      messageTemplate:
        "Price drop! {propertyName} now at ₹{price} (was ₹{oldPrice}). Limited inventory — reply OFFER to lock the price.",
      contentType: "promo",
      audienceType: "all",
      trigger: "manual",
      description: "Price drop broadcast to all leads.",
    },
  ],
  recommendationPatterns: [
    {
      id: "real_estate.budget_match",
      description: "Suggest properties matching lead's budget + location preference",
      signalFields: ["CrmLead.budget", "CrmLead.preferredLocation", "CrmLead.bHKPreference"],
      logic:
        "For each lead with score > 40, match against CrmProperty rows where price falls within their budget range and location matches. Suggest top 3 matches.",
      exampleOutput:
        "Hi Rajesh, based on your interest in a 2BHK in Andheri West (₹1-1.5 Cr budget), here are 3 matches: [Lokhandwala Heights ₹1.2 Cr, Versova Greens ₹1.45 Cr, ...]",
    },
  ],
}

const AUTO_CONFIG: IndustryProactiveConfig = {
  industry: "auto_service",
  label: "Auto Service Centre",
  dailyActions: [
    {
      id: "auto.service_due_7d",
      name: "Check vehicles due for service (7 days)",
      description:
        "Scans AutoVehicle rows where nextServiceDue is within 7 days. Creates a ReminderDispatch per vehicle owner.",
      cronPattern: "0 9 * * *",
      defaultHour: 9,
      autonomyTier: 0,
      category: "reminder",
      audienceDescription: "Vehicle owners with service due in 7 days",
      templatePreview:
        "Hi {name}, your {vehicleMake} {vehicleModel} ({regNumber}) service is due in 7 days. Book a slot — reply YES.",
    },
    {
      id: "auto.insurance_30d",
      name: "Check insurance expiring (30 days)",
      description:
        "Scans AutoVehicle rows where insuranceExpiry is within 30 days. Creates a ReminderDispatch per owner offering renewal help.",
      cronPattern: "0 9 * * *",
      defaultHour: 9,
      autonomyTier: 0,
      category: "reminder",
      templatePreview:
        "Hi {name}, your {vehicleMake} {vehicleModel} insurance expires in 30 days. Need help renewing? Reply YES.",
    },
  ],
  weeklyActions: [
    {
      id: "auto.weekly_summary",
      name: "Weekly job cards + revenue summary",
      description: "Aggregates weekly job cards + revenue + service bay utilisation.",
      cronPattern: "0 10 * * 1",
      defaultHour: 10,
      autonomyTier: 1,
      category: "insight",
    },
  ],
  broadcastTemplates: [
    {
      id: "auto.monsoon_checkup",
      name: "Monsoon Checkup Camp",
      messageTemplate:
        "Monsoon is here! Free 12-point monsoon checkup at {businessName} — brakes, wipers, tyres, battery. Book a slot this week. Reply MONSOON.",
      contentType: "promo",
      audienceType: "all",
      trigger: "manual",
      description: "Seasonal service camp broadcast.",
    },
    {
      id: "auto.amc_offer",
      name: "AMC Offer",
      messageTemplate:
        "Annual Maintenance Contract at {businessName}! {offer} on all AMC plans till {validTill}. Protect your car all year — reply AMC.",
      contentType: "promo",
      audienceType: "all",
      trigger: "manual",
      description: "AMC upsell broadcast.",
    },
  ],
  recommendationPatterns: [
    {
      id: "auto.service_history",
      description: "Suggest based on vehicle service history + odometer",
      signalFields: ["AutoVehicle.odometer", "AutoServiceRecord.serviceType", "AutoVehicle.nextServiceDue"],
      logic:
        "For vehicles approaching next service due, suggest the service type based on odometer (oil change at 10k, tyre rotation at 20k, full service at 40k).",
      exampleOutput:
        "Hi Mr. Patil, your Swift is at 40,500 km — time for a full service + tyre rotation. Book a slot at ₹3,499 (15% off this week).",
    },
  ],
}

const TRAVEL_CONFIG: IndustryProactiveConfig = {
  industry: "travel",
  label: "Travel Agency",
  dailyActions: [
    {
      id: "travel.document_reminder",
      name: "Send document reminders (7 days before trip)",
      description:
        "Scans TravelBooking rows where travelDate is within 7 days. Creates a ReminderDispatch per booking reminding them of document checklist.",
      cronPattern: "0 10 * * *",
      defaultHour: 10,
      autonomyTier: 0,
      category: "reminder",
      audienceDescription: "Customers with trips starting in 7 days",
      templatePreview:
        "Hi {name}, your {destination} trip starts in 7 days! Plz carry: passport, tickets, ID, hotel voucher. Pickup at 9 AM. Reply YES to confirm.",
    },
    {
      id: "travel.passport_expiry",
      name: "Check passport expiring (6 months before)",
      description:
        "Scans TravelCustomer rows where passportExpiry is within 180 days. Creates a ReminderDispatch per customer.",
      cronPattern: "0 10 * * *",
      defaultHour: 10,
      autonomyTier: 0,
      category: "reminder",
      templatePreview:
        "Hi {name}, your passport expires in 6 months. Renew soon to keep your travel plans on track.",
    },
  ],
  weeklyActions: [
    {
      id: "travel.weekly_summary",
      name: "Weekly bookings + revenue summary",
      description: "Aggregates weekly bookings + departures + revenue.",
      cronPattern: "0 10 * * 1",
      defaultHour: 10,
      autonomyTier: 1,
      category: "insight",
    },
  ],
  broadcastTemplates: [
    {
      id: "travel.seasonal_package",
      name: "Seasonal Package Promo",
      messageTemplate:
        "Plan your next getaway with {businessName}! {packageName} — {destination}, {duration} at ₹{price} per person. Limited slots — reply TRIP to book.",
      contentType: "promo",
      audienceType: "all",
      trigger: "manual",
      description: "Seasonal travel package broadcast.",
    },
    {
      id: "travel.early_bird",
      name: "Early Bird Offer",
      messageTemplate:
        "Early bird offer from {businessName}! Book {packageName} 60 days in advance and save 15%. Reply EARLY to lock the price.",
      contentType: "promo",
      audienceType: "all",
      trigger: "manual",
      description: "Advance booking discount broadcast.",
    },
  ],
  recommendationPatterns: [
    {
      id: "travel.repeat_destinations",
      description: "Suggest destinations based on customer's travel history",
      signalFields: ["TravelBooking.destination", "TravelBooking.packageName", "TravelCustomer.totalBookings"],
      logic:
        "For repeat customers, suggest a complementary destination (e.g. Goa travellers → Kerala). For honeymoon travellers, suggest couple-friendly destinations.",
      exampleOutput:
        "Hi Anjali, you've been to Goa twice with us — try our Munnar Tea Estate package ₹18,999 (3N/4D, couples special).",
    },
  ],
}

const RETAIL_CONFIG: IndustryProactiveConfig = {
  industry: "retail",
  label: "Kirana / Retail",
  dailyActions: [
    {
      id: "retail.top10_recommendations",
      name: "Suggest products to top 10 customers",
      description:
        "Picks the top 10 customers by LTV, runs generateRecommendations for each, and stores them as pending AiActionProposals.",
      cronPattern: "0 18 * * *",
      defaultHour: 18,
      autonomyTier: 2,
      category: "recommendation",
      audienceDescription: "Top 10 customers by LTV",
      templatePreview:
        "Hi {name}, based on your last order you usually buy Atta + Dal. Your monthly staples list with current prices is ready — reply YES.",
    },
    {
      id: "retail.birthday_wisher",
      name: "Birthday wishes with 100 bonus loyalty points",
      description:
        "Scans Customers tagged with birthday today. Creates a ReminderDispatch with the loyalty points offer.",
      cronPattern: "0 10 * * *",
      defaultHour: 10,
      autonomyTier: 0,
      category: "reminder",
      templatePreview:
        "Happy Birthday {name}! From {businessName}. Show this message for 100 bonus loyalty points today. 🎂",
    },
  ],
  weeklyActions: [
    {
      id: "retail.weekly_summary",
      name: "Weekly sales + loyalty summary",
      description: "Aggregates weekly sales + loyalty points issued + tier upgrades.",
      cronPattern: "0 10 * * 1",
      defaultHour: 10,
      autonomyTier: 1,
      category: "insight",
    },
  ],
  broadcastTemplates: [
    {
      id: "retail.monthly_staples",
      name: "Monthly Staples Reminder",
      messageTemplate:
        "Hi {name}, time to restock? Reply YES to see your monthly staples list with current prices. Free home delivery on orders above ₹999.",
      contentType: "service_reminder",
      audienceType: "segment",
      audienceFilter: { segmentName: "regular" },
      trigger: "manual",
      description: "Monthly staples reorder reminder for regular customers.",
    },
    {
      id: "retail.loyalty_tier_upgrade",
      name: "Loyalty Tier Upgrade",
      messageTemplate:
        "Congratulations {name}! You've been upgraded to {tier} tier at {businessName}. Enjoy {offer} on your next purchase. Show this message.",
      contentType: "promo",
      audienceType: "individuals",
      audienceFilter: { phones: [] },
      trigger: "manual",
      description: "Tier upgrade notification.",
    },
  ],
  recommendationPatterns: [
    {
      id: "retail.purchase_gap",
      description: "Suggest items based on last purchase + average gap",
      signalFields: ["customer.lastOrderAt", "customer.averageOrderValue", "topItems"],
      logic:
        "If customer's last order was N days ago and their average order gap is N days, suggest a reorder of their most-bought items. For 30-day gap, suggest the monthly staples list.",
      exampleOutput:
        "Hi Mrs. Iyer, your usual monthly order of Atta (25kg), Rice (10kg), Dal (5kg) is due. Current prices: ₹1,250. Reply YES for free delivery tomorrow.",
    },
  ],
}

const AGENCY_CONFIG: IndustryProactiveConfig = {
  industry: "agency",
  label: "Agency / Reseller",
  dailyActions: [
    {
      id: "agency.client_renewal_30d",
      name: "Check clients renewing in 30 days",
      description:
        "Scans AgencyClient rows where endDate is within 30 days. Creates an AiActionProposal per client for renewal outreach.",
      cronPattern: "0 10 * * *",
      defaultHour: 10,
      autonomyTier: 2,
      category: "followup",
      audienceDescription: "Clients renewing within 30 days",
      templatePreview:
        "Hi {contactName}, your {clientName} MindStack subscription renews in 30 days. Plz confirm renewal.",
    },
    {
      id: "agency.client_health_check",
      name: "Daily client health check (low usage alerts)",
      description:
        "For each active AgencyClient, queries their queryCountMonth. If below threshold, creates an internal insight proposal flagging risk.",
      cronPattern: "0 10 * * *",
      defaultHour: 10,
      autonomyTier: 1,
      category: "internal",
      templatePreview:
        "Client health alert: Restaurant XYZ used only 23 queries this month (vs 180 avg). Risk of churn — recommend check-in call.",
    },
  ],
  weeklyActions: [
    {
      id: "agency.weekly_client_health_report",
      name: "Generate client health report (Monday)",
      description:
        "Aggregates all AgencyClient rows into a single weekly InsightReport: revenue, margin, churn risk, top clients, at-risk clients.",
      cronPattern: "0 10 * * 1",
      defaultHour: 10,
      autonomyTier: 1,
      category: "insight",
      templatePreview:
        "Weekly client health report — 14 active clients, ₹1.4L MRR, ₹42K margin. 2 clients at churn risk (low usage). Top client: Test Restaurant (₹18K).",
    },
  ],
  broadcastTemplates: [
    {
      id: "agency.feature_announcement",
      name: "Feature Announcement",
      messageTemplate:
        "New feature live for your chatbot: {featureName}. Log in to {businessName} dashboard to try it. Free for all clients this month.",
      contentType: "promo",
      audienceType: "all",
      trigger: "manual",
      description: "Product update broadcast to all agency clients.",
    },
  ],
  recommendationPatterns: [
    {
      id: "agency.upgrade_path",
      description: "Suggest plan upgrade based on client's usage",
      signalFields: ["AgencyClient.planTier", "AgencyClient.monthlyFee", "client usage (queryCountMonth)"],
      logic:
        "For clients on starter plan using >70% of plan limits, suggest upgrade to growth plan. For growth clients approaching limits, suggest professional.",
      exampleOutput:
        "Hi Rajesh, Test Restaurant is on the starter plan but using 850 queries/month (starter cap: 1000). Upgrade to growth (₹2,999/mo) for 5000 queries — reply YES.",
    },
  ],
}

// ─── Phase F2 gap-fix: Coaching + MSME configs ──────────────────────────────

const COACHING_CONFIG: IndustryProactiveConfig = {
  industry: "coaching",
  label: "Coaching Institute",
  dailyActions: [
    {
      id: "coaching.fee_reminder",
      name: "Send fee reminders for overdue students",
      description: "Scans CoachingFeeRecord rows with status='overdue' (or 'pending' past dueDate + 7 days). Creates an AiActionProposal per student for fee reminder. Phase 2: WhatsApp dispatch is now wired via the `coaching.send_fee_reminder` Copilot tool (handlerRef: service:coaching-erp/whatsapp-flows.sendFeeReminder). When the proposal is approved + executed, the AI Employee tick calls whatsapp-flows.sendFeeReminder which sends the `coaching_fee_reminder` template (stages T-0, T+3, T+7) and updates the proposal status to executed.",
      cronPattern: "0 10 * * *",
      defaultHour: 10,
      autonomyTier: 1,
      category: "reminder",
      audienceDescription: "Students with overdue fees",
      templatePreview: "Hi {studentName}, this is a reminder that your fee installment of ₹{amount} is overdue. Please pay at the earliest.",
    },
    {
      id: "coaching.attendance_alert",
      name: "Flag students with low attendance",
      description: "Checks CoachingAttendance for students with <60% attendance in the last 30 days. Creates an internal insight proposal.",
      cronPattern: "0 18 * * *",
      defaultHour: 18,
      autonomyTier: 1,
      category: "internal",
      templatePreview: "Attendance alert: 3 students below 60% attendance this month. Recommend parent meeting.",
    },
    {
      id: "coaching.publish_attempt_results",
      name: "Auto-publish completed exam attempts",
      description: "At 7 PM daily, auto-publishes any submitted + graded attempts from today's exams that haven't been published yet. Triggers leaderboard refresh + parent notification (Phase 2).",
      cronPattern: "0 19 * * *",
      defaultHour: 19,
      autonomyTier: 1,
      category: "internal",
      templatePreview: "12 attempts from today's Mock Test 4 auto-published. Leaderboard refreshed.",
    },
  ],
  weeklyActions: [
    {
      id: "coaching.weekly_batch_summary",
      name: "Generate weekly batch performance summary",
      description: "Aggregates batch enrollment + fee collection + attendance into a weekly InsightReport.",
      cronPattern: "0 10 * * 1",
      defaultHour: 10,
      autonomyTier: 1,
      category: "insight",
      templatePreview: "Weekly batch report — 5 active batches, 120 students, ₹4.5L collected this month. Batch A has 92% attendance.",
    },
    {
      id: "coaching.weekly_parent_narrative",
      name: "Send weekly performance narrative to parents",
      description: "Every Monday 9 AM, auto-generates per-student weekly analysis with parent narrative + sends via WhatsApp (template: coaching_performance_insight). Calls ai-analysis-service.generateWeeklyAnalysis for each active student.",
      cronPattern: "0 9 * * 1",
      defaultHour: 9,
      autonomyTier: 1,
      category: "communication",
      templatePreview: "Weekly narrative sent to 1,200 parents. Avg AI confidence 0.82. 3 escalated to faculty.",
    },
  ],
  broadcastTemplates: [
    {
      id: "coaching.batch_announcement",
      name: "Batch Schedule Announcement",
      messageTemplate: "New batch starting: {batchName} for {course} from {startDate}. Timing: {timing}. Limited seats — enroll now!",
      contentType: "promo",
      audienceType: "all",
      trigger: "manual",
      description: "New batch enrollment broadcast.",
    },
  ],
  recommendationPatterns: [
    {
      id: "coaching.fee_followup",
      description: "Suggest fee follow-up calls for students with pending dues",
      signalFields: ["CoachingFeeRecord.status", "CoachingStudent.totalFees", "CoachingStudent.feesPaid"],
      logic: "For students where feesPaid < totalFees * 0.5, suggest a personal follow-up call to the parent.",
      exampleOutput: "Rahul Sharma has paid ₹15,000 of ₹50,000 total fees (30%). Recommend a parent meeting to discuss payment plan.",
    },
  ],
}

const MSME_CONFIG: IndustryProactiveConfig = {
  industry: "msme",
  label: "MSME Manufacturing/Trading",
  dailyActions: [
    {
      id: "msme.stock_check",
      name: "Check stock levels for low-stock products",
      description: "Scans MsmeProduct rows where stockQty < reorderLevel. Creates an AiActionProposal per product for reorder.",
      cronPattern: "0 10 * * *",
      defaultHour: 10,
      autonomyTier: 0,
      category: "reorder",
      audienceDescription: "Products below reorder level",
      templatePreview: "Stock alert: {productName} is at {stockQty} units (reorder level: {reorderLevel}). Reorder {reorderQty} units to maintain buffer.",
    },
    {
      id: "msme.work_order_check",
      name: "Check overdue work orders",
      description: "Scans MsmeWorkOrder rows where dueDate < now and status != 'completed'. Creates an internal alert proposal.",
      cronPattern: "0 18 * * *",
      defaultHour: 18,
      autonomyTier: 1,
      category: "internal",
      templatePreview: "Work order alert: WO-{number} for {productName} is overdue by {days} days. Recommend rescheduling or escalation.",
    },
  ],
  weeklyActions: [
    {
      id: "msme.weekly_production_summary",
      name: "Generate weekly production + sales summary",
      description: "Aggregates work orders completed, products sold, revenue generated into a weekly InsightReport.",
      cronPattern: "0 10 * * 1",
      defaultHour: 10,
      autonomyTier: 1,
      category: "insight",
      templatePreview: "Weekly production report — 12 work orders completed, 450 units produced, ₹3.2L revenue. 2 work orders overdue.",
    },
  ],
  broadcastTemplates: [
    {
      id: "msme.new_product_announcement",
      name: "New Product Launch",
      messageTemplate: "New product available: {productName}. Price: ₹{price}. Contact us for bulk orders.",
      contentType: "promo",
      audienceType: "all",
      trigger: "manual",
      description: "New product launch broadcast to customers.",
    },
  ],
  recommendationPatterns: [
    {
      id: "msme.vendor_negotiation",
      description: "Suggest vendor negotiation for high-cost raw materials",
      signalFields: ["MsmeProduct.costPrice", "MsmeProduct.salePrice", "margin"],
      logic: "For products where margin < 15%, suggest renegotiating with the supplier or finding alternatives.",
      exampleOutput: "Steel Rod 10mm has a margin of only 8% (cost ₹460, sell ₹500). Recommend vendor negotiation or alternative supplier.",
    },
  ],
}

// ─── Config registry ─────────────────────────────────────────────────────────
const INDUSTRY_CONFIGS: Record<string, IndustryProactiveConfig> = {
  restaurant: RESTAURANT_CONFIG,
  medical_store: MEDICAL_CONFIG,
  electronics: ELECTRONICS_CONFIG,
  salon: SALON_CONFIG,
  real_estate: REAL_ESTATE_CONFIG,
  auto_service: AUTO_CONFIG,
  travel: TRAVEL_CONFIG,
  retail: RETAIL_CONFIG,
  agency: AGENCY_CONFIG,
  coaching: COACHING_CONFIG,
  msme: MSME_CONFIG,
}

export function getIndustryProactiveConfig(businessType: string): IndustryProactiveConfig {
  return INDUSTRY_CONFIGS[businessType] || INDUSTRY_CONFIGS.retail
}

export function listIndustryProactiveConfigs(): IndustryProactiveConfig[] {
  return Object.values(INDUSTRY_CONFIGS)
}

// ════════════════════════════════════════════════════════════════════════════
// Runtime: run daily + weekly actions
// ════════════════════════════════════════════════════════════════════════════
//
// Each daily action is dispatched by ID to a concrete runner. Runners create
// real database rows (Broadcast, ReminderDispatch, AiActionProposal, etc.) so
// the owner sees actual output in the dashboard. All runners are idempotent
// within a 24h window — if the same action ran today, it skips re-creating
// the same rows (dedup by a stable key in tags/metadata).

export async function runIndustryDailyActions(
  tenantId: string,
  opts: { onlyActions?: string[] } = {}
): Promise<IndustryActionResult[]> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, businessType: true, city: true },
  })
  if (!tenant) throw new Error("Tenant not found")

  const config = getIndustryProactiveConfig(tenant.businessType)
  const results: IndustryActionResult[] = []

  for (const action of config.dailyActions) {
    if (opts.onlyActions && !opts.onlyActions.includes(action.id)) continue
    try {
      const result = await dispatchDailyAction(action.id, tenantId, tenant)
      results.push(result)
    } catch (e: any) {
      results.push({
        actionId: action.id,
        status: "failed",
        reason: e?.message || String(e),
      })
    }
  }

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: {
      action: "industry_daily_actions_run",
      industry: tenant.businessType,
      ran: results.filter((r) => r.status === "ok").length,
      skipped: results.filter((r) => r.status === "skipped").length,
      failed: results.filter((r) => r.status === "failed").length,
    },
  }).catch(() => {})

  return results
}

export async function runIndustryWeeklyActions(
  tenantId: string,
  opts: { onlyActions?: string[] } = {}
): Promise<IndustryActionResult[]> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, businessType: true, city: true },
  })
  if (!tenant) throw new Error("Tenant not found")

  const config = getIndustryProactiveConfig(tenant.businessType)
  const results: IndustryActionResult[] = []

  for (const action of config.weeklyActions) {
    if (opts.onlyActions && !opts.onlyActions.includes(action.id)) continue
    try {
      const result = await dispatchWeeklyAction(action.id, tenantId, tenant)
      results.push(result)
    } catch (e: any) {
      results.push({
        actionId: action.id,
        status: "failed",
        reason: e?.message || String(e),
      })
    }
  }

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: {
      action: "industry_weekly_actions_run",
      industry: tenant.businessType,
      ran: results.filter((r) => r.status === "ok").length,
      skipped: results.filter((r) => r.status === "skipped").length,
      failed: results.filter((r) => r.status === "failed").length,
    },
  }).catch(() => {})

  return results
}

// Convenience wrapper used by the scheduler + API.
export async function runIndustryActions(
  tenantId: string,
  opts: { onlyActions?: string[]; includeWeekly?: boolean } = {}
): Promise<IndustryRunResult> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { businessType: true },
  })
  if (!tenant) throw new Error("Tenant not found")

  const daily = await runIndustryDailyActions(tenantId, { onlyActions: opts.onlyActions })
  const weekly = opts.includeWeekly ? await runIndustryWeeklyActions(tenantId, { onlyActions: opts.onlyActions }) : []

  return {
    industry: tenant.businessType,
    ranAt: new Date().toISOString(),
    daily,
    weekly,
  }
}

// ─── Action dispatcher ─────────────────────────────────────────────────────────
async function dispatchDailyAction(
  actionId: string,
  tenantId: string,
  tenant: { id: string; name: string; businessType: string; city: string | null }
): Promise<IndustryActionResult> {
  switch (actionId) {
    // ─── Restaurant ───────────────────────────────────────────────────────────
    case "restaurant.daily_special":
      return runRestaurantDailySpecial(tenantId, tenant)
    case "restaurant.check_sold_out":
      return runRestaurantCheckSoldOut(tenantId, tenant)
    case "restaurant.reservation_reminder":
      return runRestaurantReservationReminder(tenantId, tenant)

    // ─── Medical ──────────────────────────────────────────────────────────────
    case "medical.refill_due_5d":
      return runMedicalRefillDue(tenantId, tenant, 5)
    case "medical.expiring_drugs":
      return runMedicalExpiringDrugs(tenantId, tenant, 15)
    case "medical.chronic_followup":
      return runMedicalChronicFollowup(tenantId, tenant)

    // ─── Electronics ──────────────────────────────────────────────────────────
    case "electronics.warranty_30d":
      return runElectronicsWarrantyExpiring(tenantId, tenant, 30)
    case "electronics.annual_service":
      return runElectronicsAnnualService(tenantId, tenant)

    // ─── Salon ────────────────────────────────────────────────────────────────
    case "salon.appointment_24h":
      return runSalonAppointmentReminder(tenantId, tenant, 24)
    case "salon.quarterly_visit":
      return runSalonQuarterlyVisit(tenantId, tenant)


    // ─── Real Estate ─────────────────────────────────────────────────────────
    case "real_estate.hot_leads":
      return runRealEstateHotLeads(tenantId, tenant, 55)
    case "real_estate.site_visit_24h":
      return runRealEstateSiteVisitReminder(tenantId, tenant, 24)

    // ─── Auto ──────────────────────────────────────────────────────────────────
    case "auto.service_due_7d":
      return runAutoServiceDue(tenantId, tenant, 7)
    case "auto.insurance_30d":
      return runAutoInsuranceExpiring(tenantId, tenant, 30)

    // ─── Travel ─────────────────────────────────────────────────────────────────
    case "travel.document_reminder":
      return runTravelDocumentReminder(tenantId, tenant, 7)
    case "travel.passport_expiry":
      return runTravelPassportExpiry(tenantId, tenant, 180)

    // ─── Retail ─────────────────────────────────────────────────────────────────
    case "retail.top10_recommendations":
      return runRetailTop10Recommendations(tenantId, tenant)
    case "retail.birthday_wisher":
      return runRetailBirthdayWisher(tenantId, tenant)

    // ─── Agency ─────────────────────────────────────────────────────────────────
    case "agency.client_renewal_30d":
      return runAgencyClientRenewal(tenantId, tenant, 30)
    case "agency.client_health_check":
      return runAgencyClientHealthCheck(tenantId, tenant)

    default:
      return { actionId, status: "skipped", reason: `Unknown action: ${actionId}` }
  }
}

async function dispatchWeeklyAction(
  actionId: string,
  tenantId: string,
  tenant: { id: string; name: string; businessType: string; city: string | null }
): Promise<IndustryActionResult> {
  switch (actionId) {
    case "restaurant.weekly_summary":
    case "medical.weekly_summary":
    case "electronics.weekly_summary":
    case "salon.weekly_summary":
    case "real_estate.weekly_pipeline":
    case "auto.weekly_summary":
    case "travel.weekly_summary":
    case "retail.weekly_summary":
      return runIndustryWeeklySummary(tenantId, tenant, actionId)
    case "agency.weekly_client_health_report":
      return runAgencyWeeklyClientHealth(tenantId, tenant)
    default:
      return { actionId, status: "skipped", reason: `Unknown weekly action: ${actionId}` }
  }
}

// ════════════════════════════════════════════════════════════════════════════
// Concrete daily action runners
// ════════════════════════════════════════════════════════════════════════════

// ─── Restaurant: Generate Today's Special broadcast ──────────────────────────
async function runRestaurantDailySpecial(
  tenantId: string,
  tenant: { id: string; name: string; businessType: string; city: string | null }
): Promise<IndustryActionResult> {
  // Dedup — if a "Daily Special" broadcast was created today, skip
  const today = new Date()
  const startOfDay = new Date(today)
  startOfDay.setHours(0, 0, 0, 0)
  const endOfDay = new Date(startOfDay)
  endOfDay.setDate(endOfDay.getDate() + 1)

  const existing = await db.broadcast.findFirst({
    where: {
      tenantId,
      name: { startsWith: "Daily Special —" },
      createdAt: { gte: startOfDay, lt: endOfDay },
    },
    select: { id: true },
  })
  if (existing) {
    return { actionId: "restaurant.daily_special", status: "skipped", reason: "already_created_today" }
  }

  // Pick today's special: prefer menu items flagged isSpecial; fallback to first Main Course
  const specials = await db.restMenuItem.findMany({
    where: { tenantId, isSpecial: true, isAvailable: true },
    take: 3,
    select: { id: true, name: true, price: true, description: true, category: true },
  })
  let special = specials[0]
  if (!special) {
    const fallback = await db.restMenuItem.findFirst({
      where: { tenantId, isAvailable: true, category: "Main Course" },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, price: true, description: true, category: true },
    })
    special = fallback || undefined as any
  }
  if (!special) {
    return { actionId: "restaurant.daily_special", status: "skipped", reason: "no_menu_items" }
  }

  // Generate AI copy
  const content = await generateContent({
    tenantId,
    businessName: tenant.name,
    businessType: tenant.businessType,
    city: tenant.city,
    contentType: "daily_special",
    payload: {
      itemName: special.name,
      price: special.price,
      description: special.description || "",
      mealTime: "lunch & dinner",
    },
  })

  // Create pending-approval Broadcast
  const result = await createBroadcast(tenantId, {
    name: `Daily Special — ${special.name}`,
    message: content.message,
    audienceType: "all",
    aiGenerated: true,
    scheduledAt: null,
  })

  return {
    actionId: "restaurant.daily_special",
    status: "ok",
    count: 1,
    details: {
      specialName: special.name,
      price: special.price,
      broadcastId: result.broadcast.id,
      recipientCount: result.recipientCount,
      message: content.message,
      variations: content.variations,
    },
  }
}

// ─── Restaurant: Check sold-out items from Petpooja ─────────────────────────
async function runRestaurantCheckSoldOut(
  tenantId: string,
  _tenant: { id: string; name: string; businessType: string; city: string | null }
): Promise<IndustryActionResult> {
  // In production this would call syncPetpooja with a real data source. Here
  // we check RestMenuItem rows marked isAvailable=false today as a proxy.
  const soldOut = await db.restMenuItem.findMany({
    where: { tenantId, isAvailable: false },
    take: 20,
    select: { id: true, name: true, category: true, price: true },
  })
  if (soldOut.length === 0) {
    return { actionId: "restaurant.check_sold_out", status: "ok", count: 0, reason: "no_sold_out_items" }
  }

  // Dedup — one proposal per day
  const today = new Date()
  const startOfDay = new Date(today)
  startOfDay.setHours(0, 0, 0, 0)
  const existing = await db.aiActionProposal.findFirst({
    where: {
      tenantId,
      proposalType: "insight",
      title: "Daily Sold-Out Alert",
      createdAt: { gte: startOfDay },
    },
    select: { id: true },
  })
  if (existing) {
    return { actionId: "restaurant.check_sold_out", status: "skipped", reason: "already_alerted_today" }
  }

  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      proposalType: "insight",
      title: "Daily Sold-Out Alert",
      description: `${soldOut.length} items marked sold-out today: ${soldOut.slice(0, 5).map((s) => s.name).join(", ")}${soldOut.length > 5 ? "..." : ""}`,
      actionData: JSON.stringify({ soldOutItems: soldOut, source: "petpooja_sync" }),
      status: "pending",
      autonomyTier: 1,
      priority: "high",
    },
  })

  return {
    actionId: "restaurant.check_sold_out",
    status: "ok",
    count: soldOut.length,
    details: { proposalId: proposal.id, soldOutItems: soldOut.slice(0, 5) },
  }
}

// ─── Restaurant: Reservation reminders ────────────────────────────────────────
async function runRestaurantReservationReminder(
  tenantId: string,
  tenant: { id: string; name: string; businessType: string; city: string | null }
): Promise<IndustryActionResult> {
  const now = new Date()
  const tomorrowEnd = new Date(now.getTime() + 36 * 60 * 60 * 1000) // next 36h window
  const tomorrowStart = new Date(now.getTime() + 12 * 60 * 60 * 1000)

  const reservations = await db.restReservation.findMany({
    where: {
      tenantId,
      scheduledAt: { gte: tomorrowStart, lte: tomorrowEnd },
      status: "confirmed",
    },
    select: { id: true, customerName: true, customerPhone: true, partySize: true, scheduledAt: true },
    take: 50,
  })

  let created = 0
  for (const r of reservations) {
    if (!r.customerPhone) continue
    const dedupKey = `rest-resv-${r.id}`
    const existing = await db.reminderDispatch.findFirst({
      where: {
        tenantId,
        customerPhone: r.customerPhone,
        message: { contains: dedupKey },
        createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    })
    if (existing) continue

    const message = `Hi ${r.customerName.split(" ")[0]}, reminder: your table for ${r.partySize} at ${tenant.name} is booked for tomorrow at ${r.scheduledAt.toLocaleString("en-IN", { hour: "2-digit", minute: "2-digit" })}. Reply CONFIRM or CANCEL. [${dedupKey}]`
    await db.reminderDispatch.create({
      data: {
        reminderRuleId: await getOrCreateInternalRuleId(tenantId, "restaurant.reservation_reminder", "Reservation Reminder (24h)"),
        tenantId,
        customerPhone: r.customerPhone,
        customerName: r.customerName,
        message,
        scheduledAt: now,
        status: "pending",
      },
    })
    created++
  }

  return { actionId: "restaurant.reservation_reminder", status: "ok", count: created, details: { scanned: reservations.length } }
}

// ─── Medical: Refill due in N days ────────────────────────────────────────────
async function runMedicalRefillDue(
  tenantId: string,
  tenant: { id: string; name: string; businessType: string; city: string | null },
  daysBefore: number
): Promise<IndustryActionResult> {
  const now = new Date()
  const targetFrom = new Date(now.getTime())
  const targetTo = new Date(now.getTime() + daysBefore * 24 * 60 * 60 * 1000)

  const refills = await db.medRefill.findMany({
    where: {
      tenantId,
      refillDate: { gte: targetFrom, lte: targetTo },
      status: { in: ["pending", "sent"] },
    },
    select: { id: true, patientName: true, patientPhone: true, drugName: true, dosage: true, refillDate: true },
    take: 100,
  })

  const ruleId = await getOrCreateInternalRuleId(tenantId, "medical.refill_due_5d", "Refill Reminder (5 days before)")
  let created = 0
  for (const r of refills) {
    if (!r.patientPhone) continue
    const dedupKey = `med-refill-${r.id}`
    const existing = await db.reminderDispatch.findFirst({
      where: {
        tenantId,
        customerPhone: r.patientPhone,
        message: { contains: dedupKey },
        createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    })
    if (existing) continue

    const message = `Hi ${r.patientName.split(" ")[0]}, your ${r.drugName} refill is due in ${daysBefore} days. Reply YES to confirm — we'll have it ready for pickup or home delivery. [${dedupKey}]`
    await db.reminderDispatch.create({
      data: {
        reminderRuleId: ruleId,
        tenantId,
        customerPhone: r.patientPhone,
        customerName: r.patientName,
        message,
        scheduledAt: now,
        status: "pending",
      },
    })
    created++
  }

  return {
    actionId: "medical.refill_due_5d",
    status: "ok",
    count: created,
    details: { scanned: refills.length, daysBefore },
  }
}

// ─── Medical: Expiring drugs (internal alert) ─────────────────────────────────
async function runMedicalExpiringDrugs(
  tenantId: string,
  _tenant: { id: string; name: string; businessType: string; city: string | null },
  daysBefore: number
): Promise<IndustryActionResult> {
  const now = new Date()
  const targetFrom = new Date(now.getTime())
  const targetTo = new Date(now.getTime() + daysBefore * 24 * 60 * 60 * 1000)

  const drugs = await db.medDrug.findMany({
    where: { tenantId, expiryDate: { gte: targetFrom, lte: targetTo } },
    select: { id: true, name: true, batchNumber: true, expiryDate: true, stockQuantity: true },
    take: 50,
  })
  if (drugs.length === 0) {
    return { actionId: "medical.expiring_drugs", status: "ok", count: 0, reason: "no_expiring_drugs" }
  }

  // Dedup per day
  const startOfDay = new Date(now)
  startOfDay.setHours(0, 0, 0, 0)
  const existing = await db.aiActionProposal.findFirst({
    where: {
      tenantId,
      title: "Expiring Drugs Alert",
      createdAt: { gte: startOfDay },
    },
    select: { id: true },
  })
  if (existing) {
    return { actionId: "medical.expiring_drugs", status: "skipped", reason: "already_alerted_today" }
  }

  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      proposalType: "insight",
      title: "Expiring Drugs Alert",
      description: `${drugs.length} drug batches expiring within ${daysBefore} days. Plan clearance sale or return to supplier.`,
      actionData: JSON.stringify({ drugs, daysBefore }),
      status: "pending",
      autonomyTier: 1,
      priority: "high",
    },
  })

  return { actionId: "medical.expiring_drugs", status: "ok", count: drugs.length, details: { proposalId: proposal.id } }
}

// ─── Medical: Chronic patient 90-day follow-up ───────────────────────────────
async function runMedicalChronicFollowup(
  tenantId: string,
  tenant: { id: string; name: string; businessType: string; city: string | null }
): Promise<IndustryActionResult> {
  const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
  const customers = await db.customer.findMany({
    where: {
      tenantId,
      isOptedIn: true,
      phone: { not: null },
      segment: "chronic",
      OR: [{ lastVisitAt: { lt: cutoff } }, { lastVisitAt: null, createdAt: { lt: cutoff } }],
    },
    select: { id: true, name: true, phone: true, lastVisitAt: true },
    take: 100,
  })

  const ruleId = await getOrCreateInternalRuleId(tenantId, "medical.chronic_followup", "Chronic Patient 90-day Follow-up")
  const now = new Date()
  let created = 0
  for (const c of customers) {
    if (!c.phone) continue
    const dedupKey = `med-chronic-${c.id}`
    const existing = await db.reminderDispatch.findFirst({
      where: {
        tenantId,
        customerPhone: c.phone,
        message: { contains: dedupKey },
        createdAt: { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    })
    if (existing) continue

    const message = `Hi ${c.name?.split(" ")[0] || "there"}, it's been 3 months since your last visit to ${tenant.name}. Would you like to schedule a refill consultation? [${dedupKey}]`
    await db.reminderDispatch.create({
      data: {
        reminderRuleId: ruleId,
        tenantId,
        customerId: c.id,
        customerPhone: c.phone,
        customerName: c.name,
        message,
        scheduledAt: now,
        status: "pending",
      },
    })
    created++
  }

  return { actionId: "medical.chronic_followup", status: "ok", count: created, details: { scanned: customers.length } }
}

// ─── Electronics: Warranty expiring in N days ─────────────────────────────────
async function runElectronicsWarrantyExpiring(
  tenantId: string,
  _tenant: { id: string; name: string; businessType: string; city: string | null },
  daysBefore: number
): Promise<IndustryActionResult> {
  const now = new Date()
  const targetFrom = new Date(now.getTime())
  const targetTo = new Date(now.getTime() + daysBefore * 24 * 60 * 60 * 1000)

  const sales = await db.elecSale.findMany({
    where: { tenantId, warrantyEndDate: { gte: targetFrom, lte: targetTo }, status: "sold" },
    select: {
      id: true,
      customerName: true,
      customerPhone: true,
      productName: true,
      salePrice: true,
      warrantyEndDate: true,
    },
    take: 100,
  })

  let created = 0
  for (const s of sales) {
    if (!s.customerPhone) continue
    const dedupKey = `elec-warranty-${s.id}`
    const existing = await db.aiActionProposal.findFirst({
      where: {
        tenantId,
        proposalType: "followup",
        actionData: { contains: dedupKey },
        createdAt: { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    })
    if (existing) continue

    const extensionPrice = Math.round((s.salePrice || 0) * 0.05) // 5% of sale price
    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        proposalType: "followup",
        title: `Warranty Extension — ${s.productName}`,
        description: `Customer's warranty expires in ${daysBefore} days. Offer extension at ₹${extensionPrice}.`,
        actionData: JSON.stringify({
          dedupKey,
          saleId: s.id,
          customerName: s.customerName,
          customerPhone: s.customerPhone,
          productName: s.productName,
          warrantyEndDate: s.warrantyEndDate.toISOString().slice(0, 10),
          extensionPrice,
          messageTemplate: `Hi ${s.customerName.split(" ")[0]}, your ${s.productName} warranty expires in ${daysBefore} days. Extend it for just ₹${extensionPrice} — protect your device another year. Reply YES.`,
        }),
        status: "pending",
        autonomyTier: 2,
        priority: "medium",
      },
    })
    void proposal
    created++
  }

  return {
    actionId: "electronics.warranty_30d",
    status: "ok",
    count: created,
    details: { scanned: sales.length, daysBefore },
  }
}

// ─── Electronics: Annual service check ─────────────────────────────────────────
async function runElectronicsAnnualService(
  tenantId: string,
  tenant: { id: string; name: string; businessType: string; city: string | null }
): Promise<IndustryActionResult> {
  const now = new Date()
  const targetFrom = new Date(now.getTime())
  const targetTo = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)

  const sales = await db.elecSale.findMany({
    where: { tenantId, warrantyEndDate: { gte: targetFrom, lte: targetTo }, status: "sold" },
    select: { id: true, customerName: true, customerPhone: true, productName: true },
    take: 100,
  })

  const ruleId = await getOrCreateInternalRuleId(tenantId, "electronics.annual_service", "Electronics Annual Service Reminder")
  let created = 0
  for (const s of sales) {
    if (!s.customerPhone) continue
    const dedupKey = `elec-annual-${s.id}`
    const existing = await db.reminderDispatch.findFirst({
      where: {
        tenantId,
        customerPhone: s.customerPhone,
        message: { contains: dedupKey },
        createdAt: { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    })
    if (existing) continue

    const message = `Hi ${s.customerName.split(" ")[0]}, it's been almost a year since you bought ${s.productName}. Book a free health-check at ${tenant.name}. Reply YES. [${dedupKey}]`
    await db.reminderDispatch.create({
      data: {
        reminderRuleId: ruleId,
        tenantId,
        customerPhone: s.customerPhone,
        customerName: s.customerName,
        message,
        scheduledAt: now,
        status: "pending",
      },
    })
    created++
  }

  return { actionId: "electronics.annual_service", status: "ok", count: created, details: { scanned: sales.length } }
}

// ─── Salon: Appointment reminder ─────────────────────────────────────────────
async function runSalonAppointmentReminder(
  tenantId: string,
  tenant: { id: string; name: string; businessType: string; city: string | null },
  hoursBefore: number
): Promise<IndustryActionResult> {
  const now = new Date()
  const targetFrom = new Date(now.getTime())
  const targetTo = new Date(now.getTime() + hoursBefore * 60 * 60 * 1000)

  const appts = await db.salonAppointment.findMany({
    where: {
      tenantId,
      scheduledAt: { gte: targetFrom, lte: targetTo },
      status: "booked",
    },
    include: {
      service: { select: { name: true } },
      stylist: { select: { name: true } },
    },
    take: 100,
  })

  const ruleId = await getOrCreateInternalRuleId(tenantId, "salon.appointment_24h", "Salon Appointment Reminder (24h)")
  let created = 0
  for (const a of appts) {
    if (!a.customerPhone) continue
    const dedupKey = `salon-appt-${a.id}`
    const existing = await db.reminderDispatch.findFirst({
      where: {
        tenantId,
        customerPhone: a.customerPhone,
        message: { contains: dedupKey },
        createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    })
    if (existing) continue

    const apptTime = a.scheduledAt.toLocaleString("en-IN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" })
    const message = `Hi ${a.customerName.split(" ")[0]}, reminder: your ${a.service?.name || "service"} appointment with ${a.stylist?.name || "any stylist"} is tomorrow at ${apptTime}. Reply YES to confirm or CANCEL to reschedule. [${dedupKey}]`
    await db.reminderDispatch.create({
      data: {
        reminderRuleId: ruleId,
        tenantId,
        customerPhone: a.customerPhone,
        customerName: a.customerName,
        message,
        scheduledAt: now,
        status: "pending",
      },
    })
    created++
  }

  return { actionId: "salon.appointment_24h", status: "ok", count: created, details: { scanned: appts.length } }
}

// ─── Salon: Quarterly visit reminder ─────────────────────────────────────────
async function runSalonQuarterlyVisit(
  tenantId: string,
  tenant: { id: string; name: string; businessType: string; city: string | null }
): Promise<IndustryActionResult> {
  const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
  const customers = await db.customer.findMany({
    where: {
      tenantId,
      isOptedIn: true,
      phone: { not: null },
      OR: [{ lastVisitAt: { lt: cutoff } }, { lastVisitAt: null, createdAt: { lt: cutoff } }],
    },
    select: { id: true, name: true, phone: true },
    take: 100,
  })

  const ruleId = await getOrCreateInternalRuleId(tenantId, "salon.quarterly_visit", "Salon Quarterly Visit Reminder")
  const now = new Date()
  let created = 0
  for (const c of customers) {
    if (!c.phone) continue
    const dedupKey = `salon-qtr-${c.id}`
    const existing = await db.reminderDispatch.findFirst({
      where: {
        tenantId,
        customerPhone: c.phone,
        message: { contains: dedupKey },
        createdAt: { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    })
    if (existing) continue

    const message = `Hi ${c.name?.split(" ")[0] || "there"}, time for your quarterly ${tenant.name} visit? Reply YES to book your slot. [${dedupKey}]`
    await db.reminderDispatch.create({
      data: {
        reminderRuleId: ruleId,
        tenantId,
        customerId: c.id,
        customerPhone: c.phone,
        customerName: c.name,
        message,
        scheduledAt: now,
        status: "pending",
      },
    })
    created++
  }

  return { actionId: "salon.quarterly_visit", status: "ok", count: created, details: { scanned: customers.length } }
}





// ─── Real Estate: Hot leads ──────────────────────────────────────────────────
async function runRealEstateHotLeads(
  tenantId: string,
  _tenant: { id: string; name: string; businessType: string; city: string | null },
  minScore: number
): Promise<IndustryActionResult> {
  const leads = await db.crmLead.findMany({
    where: {
      tenantId,
      qualificationScore: { gte: minScore },
      status: { in: ["new", "contacted", "qualified"] },
    },
    select: { id: true, name: true, phone: true, budget: true, preferredLocation: true, bHKPreference: true, qualificationScore: true, lastContactedAt: true },
    take: 100,
  })

  const now = new Date()
  let created = 0
  for (const l of leads) {
    if (!l.phone) continue
    const dedupKey = `re-hot-${l.id}`
    const existing = await db.aiActionProposal.findFirst({
      where: {
        tenantId,
        proposalType: "followup",
        actionData: { contains: dedupKey },
        createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    })
    if (existing) continue

    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        proposalType: "followup",
        title: `Hot Lead Follow-up — ${l.name || "Prospect"} (score ${l.qualificationScore})`,
        description: `Lead scored ${l.qualificationScore}/100 (threshold ${minScore}). Last contacted: ${l.lastContactedAt?.toISOString().slice(0, 10) || "never"}. Follow up with property matches.`,
        actionData: JSON.stringify({
          dedupKey,
          leadId: l.id,
          leadName: l.name,
          leadPhone: l.phone,
          budget: l.budget,
          preferredLocation: l.preferredLocation,
          bHKPreference: l.bHKPreference,
          qualificationScore: l.qualificationScore,
          messageTemplate: `Hi ${l.name || "there"}, just following up on your interest in a ${l.bHKPreference || "property"} at ${l.preferredLocation || "your preferred location"}. Shall I share more details or schedule a site visit?`,
        }),
        status: "pending",
        autonomyTier: 2,
        priority: "high",
      },
    })
    void proposal
    created++
  }

  return { actionId: "real_estate.hot_leads", status: "ok", count: created, details: { scanned: leads.length, minScore } }
}

// ─── Real Estate: Site visit reminder ────────────────────────────────────────
async function runRealEstateSiteVisitReminder(
  tenantId: string,
  _tenant: { id: string; name: string; businessType: string; city: string | null },
  hoursBefore: number
): Promise<IndustryActionResult> {
  const now = new Date()
  const targetFrom = new Date(now.getTime())
  const targetTo = new Date(now.getTime() + hoursBefore * 60 * 60 * 1000)

  const visits = await db.crmSiteVisit.findMany({
    where: { tenantId, scheduledAt: { gte: targetFrom, lte: targetTo }, status: "scheduled" },
    include: {
      lead: { select: { name: true, phone: true } },
      property: { select: { title: true, location: true } },
    },
    take: 100,
  })

  const ruleId = await getOrCreateInternalRuleId(tenantId, "real_estate.site_visit_24h", "Real Estate Site Visit Reminder (24h)")
  let created = 0
  for (const v of visits) {
    const phone = v.lead?.phone
    if (!phone) continue
    const dedupKey = `re-visit-${v.id}`
    const existing = await db.reminderDispatch.findFirst({
      where: {
        tenantId,
        customerPhone: phone,
        message: { contains: dedupKey },
        createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    })
    if (existing) continue

    const visitTime = v.scheduledAt.toLocaleString("en-IN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" })
    const message = `Hi ${v.lead?.name || "there"}, reminder: your site visit for ${v.property?.title || "Property"} at ${v.property?.location || ""} is tomorrow at ${visitTime}. Reply YES to confirm. [${dedupKey}]`
    await db.reminderDispatch.create({
      data: {
        reminderRuleId: ruleId,
        tenantId,
        customerPhone: phone,
        customerName: v.lead?.name || "Prospect",
        message,
        scheduledAt: now,
        status: "pending",
      },
    })
    created++
  }

  return { actionId: "real_estate.site_visit_24h", status: "ok", count: created, details: { scanned: visits.length } }
}

// ─── Auto: Service due ────────────────────────────────────────────────────────
async function runAutoServiceDue(
  tenantId: string,
  _tenant: { id: string; name: string; businessType: string; city: string | null },
  daysBefore: number
): Promise<IndustryActionResult> {
  const now = new Date()
  const targetFrom = new Date(now.getTime())
  const targetTo = new Date(now.getTime() + daysBefore * 24 * 60 * 60 * 1000)

  const vehicles = await db.autoVehicle.findMany({
    where: { tenantId, nextServiceDue: { gte: targetFrom, lte: targetTo } },
    select: { id: true, regNumber: true, make: true, model: true, ownerName: true, ownerPhone: true, nextServiceDue: true },
    take: 100,
  })

  const ruleId = await getOrCreateInternalRuleId(tenantId, "auto.service_due_7d", "Auto Service Due Reminder (7d)")
  let created = 0
  for (const v of vehicles) {
    if (!v.ownerPhone) continue
    const dedupKey = `auto-svc-${v.id}`
    const existing = await db.reminderDispatch.findFirst({
      where: {
        tenantId,
        customerPhone: v.ownerPhone,
        message: { contains: dedupKey },
        createdAt: { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    })
    if (existing) continue

    const message = `Hi ${v.ownerName.split(" ")[0]}, your ${v.make} ${v.model} (${v.regNumber}) service is due in ${daysBefore} days. Book a slot — reply YES. [${dedupKey}]`
    await db.reminderDispatch.create({
      data: {
        reminderRuleId: ruleId,
        tenantId,
        customerPhone: v.ownerPhone,
        customerName: v.ownerName,
        message,
        scheduledAt: now,
        status: "pending",
      },
    })
    created++
  }

  return { actionId: "auto.service_due_7d", status: "ok", count: created, details: { scanned: vehicles.length } }
}

// ─── Auto: Insurance expiring ─────────────────────────────────────────────────
async function runAutoInsuranceExpiring(
  tenantId: string,
  _tenant: { id: string; name: string; businessType: string; city: string | null },
  daysBefore: number
): Promise<IndustryActionResult> {
  // AutoVehicle has no insuranceExpiry field per the current schema. We expose
  // this as a no-op for now (returns scanned=0) — production will add the field
  // and the matcher becomes live.
  void tenantId
  void daysBefore
  return { actionId: "auto.insurance_30d", status: "ok", count: 0, reason: "insurance_expiry_field_not_in_schema" }
}

// ─── Travel: Document reminder ─────────────────────────────────────────────────
async function runTravelDocumentReminder(
  tenantId: string,
  _tenant: { id: string; name: string; businessType: string; city: string | null },
  daysBefore: number
): Promise<IndustryActionResult> {
  const now = new Date()
  const targetFrom = new Date(now.getTime())
  const targetTo = new Date(now.getTime() + daysBefore * 24 * 60 * 60 * 1000)

  const bookings = await db.travelBooking.findMany({
    where: { tenantId, travelDate: { gte: targetFrom, lte: targetTo }, status: { in: ["confirmed", "pending"] } },
    select: { id: true, customerName: true, customerPhone: true, destination: true, packageName: true, travelDate: true },
    take: 100,
  })

  const ruleId = await getOrCreateInternalRuleId(tenantId, "travel.document_reminder", "Travel Document Reminder (7d)")
  let created = 0
  for (const b of bookings) {
    if (!b.customerPhone) continue
    const dedupKey = `travel-doc-${b.id}`
    const existing = await db.reminderDispatch.findFirst({
      where: {
        tenantId,
        customerPhone: b.customerPhone,
        message: { contains: dedupKey },
        createdAt: { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    })
    if (existing) continue

    const message = `Hi ${b.customerName.split(" ")[0]}, your ${b.destination} trip starts in ${daysBefore} days! Plz carry: passport, tickets, ID, hotel voucher. Pickup at 9 AM. Reply YES to confirm. [${dedupKey}]`
    await db.reminderDispatch.create({
      data: {
        reminderRuleId: ruleId,
        tenantId,
        customerPhone: b.customerPhone,
        customerName: b.customerName,
        message,
        scheduledAt: now,
        status: "pending",
      },
    })
    created++
  }

  return { actionId: "travel.document_reminder", status: "ok", count: created, details: { scanned: bookings.length } }
}

// ─── Travel: Passport expiry ──────────────────────────────────────────────────
async function runTravelPassportExpiry(
  tenantId: string,
  _tenant: { id: string; name: string; businessType: string; city: string | null },
  daysBefore: number
): Promise<IndustryActionResult> {
  const now = new Date()
  const targetFrom = new Date(now.getTime())
  const targetTo = new Date(now.getTime() + daysBefore * 24 * 60 * 60 * 1000)

  const customers = await db.travelCustomer.findMany({
    where: { tenantId, passportExpiry: { gte: targetFrom, lte: targetTo } },
    select: { id: true, name: true, phone: true, passportExpiry: true },
    take: 100,
  })

  const ruleId = await getOrCreateInternalRuleId(tenantId, "travel.passport_expiry", "Travel Passport Expiry Reminder")
  let created = 0
  for (const c of customers) {
    if (!c.phone) continue
    const dedupKey = `travel-passport-${c.id}`
    const existing = await db.reminderDispatch.findFirst({
      where: {
        tenantId,
        customerPhone: c.phone,
        message: { contains: dedupKey },
        createdAt: { gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    })
    if (existing) continue

    const message = `Hi ${c.name.split(" ")[0]}, your passport expires in ${Math.round(daysBefore / 30)} months. Renew soon to keep your travel plans on track. [${dedupKey}]`
    await db.reminderDispatch.create({
      data: {
        reminderRuleId: ruleId,
        tenantId,
        customerPhone: c.phone,
        customerName: c.name,
        message,
        scheduledAt: now,
        status: "pending",
      },
    })
    created++
  }

  return { actionId: "travel.passport_expiry", status: "ok", count: created, details: { scanned: customers.length } }
}

// ─── Retail: Top 10 recommendations ───────────────────────────────────────────
async function runRetailTop10Recommendations(
  tenantId: string,
  _tenant: { id: string; name: string; businessType: string; city: string | null }
): Promise<IndustryActionResult> {
  // Lazy import to avoid circular dependency with proactive-ai
  const { generateRecommendations } = await import("./proactive-ai")
  const topCustomers = await db.customer.findMany({
    where: { tenantId },
    orderBy: { lifetimeValue: "desc" },
    take: 10,
    select: { id: true, name: true, lifetimeValue: true },
  })

  let generated = 0
  let failed = 0
  for (const c of topCustomers) {
    try {
      const result = await generateRecommendations(tenantId, c.id)
      generated += result.recommendations.length
    } catch {
      failed++
    }
  }

  return {
    actionId: "retail.top10_recommendations",
    status: "ok",
    count: generated,
    details: { topCustomers: topCustomers.length, generated, failed },
  }
}

// ─── Retail: Birthday wisher ─────────────────────────────────────────────────
async function runRetailBirthdayWisher(
  tenantId: string,
  tenant: { id: string; name: string; businessType: string; city: string | null }
): Promise<IndustryActionResult> {
  // The reminder-engine already fires birthday_today rules. This action is a
  // explicit no-op wrapper so the dashboard can show "Birthday Wisher: ran, 0 today"
  // instead of relying on the implicit rule.
  const todayMonthDay = `${String(new Date().getMonth() + 1).padStart(2, "0")}-${String(new Date().getDate()).padStart(2, "0")}`
  const customers = await db.customer.findMany({
    where: { tenantId, isOptedIn: true, phone: { not: null }, tags: { not: null } },
    select: { id: true, name: true, phone: true, tags: true },
  })

  let birthdayCount = 0
  for (const c of customers) {
    try {
      const tags = JSON.parse(c.tags || "[]")
      let birthday: string | undefined
      if (Array.isArray(tags)) {
        const entry = tags.find((t: any) => t && typeof t === "object" && (t.birthDate || t.birthday))
        birthday = entry?.birthDate || entry?.birthday
      } else if (typeof tags === "object") {
        birthday = tags.birthDate || tags.birthday
      }
      if (!birthday) continue
      const mmdd = birthday.length === 10 ? birthday.slice(5) : birthday
      if (mmdd === todayMonthDay) birthdayCount++
    } catch {}
  }

  return {
    actionId: "retail.birthday_wisher",
    status: "ok",
    count: birthdayCount,
    details: { todayMonthDay, businessName: tenant.name },
  }
}

// ─── Agency: Client renewal 30d ───────────────────────────────────────────────
async function runAgencyClientRenewal(
  tenantId: string,
  _tenant: { id: string; name: string; businessType: string; city: string | null },
  daysBefore: number
): Promise<IndustryActionResult> {
  const now = new Date()
  const targetFrom = new Date(now.getTime())
  const targetTo = new Date(now.getTime() + daysBefore * 24 * 60 * 60 * 1000)

  const clients = await db.agencyClient.findMany({
    where: { tenantId, endDate: { gte: targetFrom, lte: targetTo }, status: "active" },
    select: { id: true, clientName: true, contactName: true, contactPhone: true, endDate: true },
    take: 100,
  })

  let created = 0
  for (const c of clients) {
    const dedupKey = `agency-renewal-${c.id}`
    const existing = await db.aiActionProposal.findFirst({
      where: {
        tenantId,
        proposalType: "followup",
        actionData: { contains: dedupKey },
        createdAt: { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    })
    if (existing) continue

    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        proposalType: "followup",
        title: `Client Renewal — ${c.clientName}`,
        description: `Client subscription renews in ${daysBefore} days. Contact ${c.contactName} to confirm.`,
        actionData: JSON.stringify({
          dedupKey,
          clientId: c.id,
          clientName: c.clientName,
          contactName: c.contactName,
          contactPhone: c.contactPhone,
          endDate: c.endDate?.toISOString().slice(0, 10),
          messageTemplate: `Hi ${c.contactName}, your ${c.clientName} MindStack subscription renews in 30 days. Plz confirm renewal.`,
        }),
        status: "pending",
        autonomyTier: 2,
        priority: "high",
      },
    })
    void proposal
    created++
  }

  return { actionId: "agency.client_renewal_30d", status: "ok", count: created, details: { scanned: clients.length } }
}

// ─── Agency: Client health check ──────────────────────────────────────────────
async function runAgencyClientHealthCheck(
  tenantId: string,
  _tenant: { id: string; name: string; businessType: string; city: string | null }
): Promise<IndustryActionResult> {
  const clients = await db.agencyClient.findMany({
    where: { tenantId, status: "active" },
    select: { id: true, clientName: true, contactName: true, monthlyFee: true },
    take: 100,
  })
  if (clients.length === 0) {
    return { actionId: "agency.client_health_check", status: "ok", count: 0, reason: "no_active_clients" }
  }

  // Dedup per day
  const startOfDay = new Date()
  startOfDay.setHours(0, 0, 0, 0)
  const existing = await db.aiActionProposal.findFirst({
    where: { tenantId, title: "Daily Client Health Check", createdAt: { gte: startOfDay } },
    select: { id: true },
  })
  if (existing) {
    return { actionId: "agency.client_health_check", status: "skipped", reason: "already_checked_today" }
  }

  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      proposalType: "insight",
      title: "Daily Client Health Check",
      description: `${clients.length} active clients. Review usage metrics for churn risk.`,
      actionData: JSON.stringify({ clients: clients.map((c) => ({ id: c.id, name: c.clientName, contactName: c.contactName, monthlyFee: c.monthlyFee })) }),
      status: "pending",
      autonomyTier: 1,
      priority: "low",
    },
  })

  return { actionId: "agency.client_health_check", status: "ok", count: clients.length, details: { proposalId: proposal.id } }
}

// ════════════════════════════════════════════════════════════════════════════
// Weekly action runners
// ════════════════════════════════════════════════════════════════════════════

// ─── Generic weekly summary (one per industry) ──────────────────────────────
async function runIndustryWeeklySummary(
  tenantId: string,
  tenant: { id: string; name: string; businessType: string; city: string | null },
  actionId: string
): Promise<IndustryActionResult> {
  const now = new Date()
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)

  const [orders, revenueAgg, newCustomers, atRisk] = await Promise.all([
    db.orderEvent.count({ where: { tenantId, createdAt: { gte: weekAgo } } }),
    db.orderEvent.aggregate({ where: { tenantId, createdAt: { gte: weekAgo } }, _sum: { totalAmount: true } }),
    db.customer.count({ where: { tenantId, createdAt: { gte: weekAgo } } }),
    db.customer.count({ where: { tenantId, churnRiskScore: { gte: 50 } } }),
  ])
  const revenue = revenueAgg._sum.totalAmount || 0

  // Top items
  const recentOrders = await db.orderEvent.findMany({
    where: { tenantId, createdAt: { gte: weekAgo } },
    select: { items: true },
    take: 500,
  })
  const itemFreq: Record<string, number> = {}
  for (const o of recentOrders) {
    let items: any[] = []
    try { items = JSON.parse(o.items) } catch {}
    for (const it of items) {
      const k = String(it.name || "unknown")
      itemFreq[k] = (itemFreq[k] || 0) + Number(it.qty || 1)
    }
  }
  const topItem = Object.entries(itemFreq).sort((a, b) => b[1] - a[1])[0]?.[0] || "N/A"

  const period = `${now.getFullYear()}-W${String(getISOWeek(now)).padStart(2, "0")}`
  const content = `Weekly summary for ${tenant.name} (${tenant.businessType}):
Orders: ${orders} | Revenue: ₹${revenue.toFixed(0)} | New customers: ${newCustomers} | At-risk customers: ${atRisk}
Top item: ${topItem}
Recommendation: ${atRisk > 0 ? `send win-back broadcast to ${atRisk} at-risk customers` : "maintain current operations"}`

  // Dedup — one weekly summary per ISO week
  const existing = await db.insightReport.findFirst({ where: { tenantId, reportType: "weekly", period }, select: { id: true } })
  if (existing) {
    return { actionId, status: "skipped", reason: "already_generated_this_week" }
  }

  const report = await db.insightReport.create({
    data: {
      tenantId,
      reportType: "weekly",
      content,
      metrics: JSON.stringify({ orders, revenue, newCustomers, atRisk, topItem, period }),
      highlights: JSON.stringify([`Revenue ₹${revenue.toFixed(0)}`, `${orders} orders`, `${newCustomers} new customers`]),
      period,
    },
  })

  return {
    actionId,
    status: "ok",
    count: 1,
    details: { reportId: report.id, period, orders, revenue, newCustomers, atRisk, topItem },
  }
}

// ─── Agency: Weekly client health report ─────────────────────────────────────
async function runAgencyWeeklyClientHealth(
  tenantId: string,
  tenant: { id: string; name: string; businessType: string; city: string | null }
): Promise<IndustryActionResult> {
  const clients = await db.agencyClient.findMany({
    where: { tenantId, status: "active" },
    select: { id: true, clientName: true, contactName: true, monthlyFee: true, costPrice: true, margin: true, endDate: true },
    take: 200,
  })
  if (clients.length === 0) {
    return { actionId: "agency.weekly_client_health_report", status: "skipped", reason: "no_active_clients" }
  }

  const totalMrr = clients.reduce((s, c) => s + (c.monthlyFee || 0), 0)
  const totalMargin = clients.reduce((s, c) => s + (c.margin || 0), 0)
  const renewingSoon = clients.filter((c) => c.endDate && new Date(c.endDate).getTime() < Date.now() + 30 * 24 * 60 * 60 * 1000).length
  const topClient = clients.sort((a, b) => (b.monthlyFee || 0) - (a.monthlyFee || 0))[0]

  const now = new Date()
  const period = `${now.getFullYear()}-W${String(getISOWeek(now)).padStart(2, "0")}`
  const content = `Weekly client health report for ${tenant.name}:
Active clients: ${clients.length}
Total MRR: ₹${totalMrr.toFixed(0)}
Total margin: ₹${totalMargin.toFixed(0)}
Clients renewing within 30 days: ${renewingSoon}
Top client: ${topClient?.clientName || "N/A"} (₹${topClient?.monthlyFee || 0}/mo)
Recommendation: ${renewingSoon > 0 ? `follow up with ${renewingSoon} clients renewing this month` : "maintain current client relationships"}`

  const existing = await db.insightReport.findFirst({ where: { tenantId, reportType: "weekly", period }, select: { id: true } })
  if (existing) {
    return { actionId: "agency.weekly_client_health_report", status: "skipped", reason: "already_generated_this_week" }
  }

  const report = await db.insightReport.create({
    data: {
      tenantId,
      reportType: "weekly",
      content,
      metrics: JSON.stringify({ activeClients: clients.length, totalMrr, totalMargin, renewingSoon, topClient: topClient?.clientName }),
      highlights: JSON.stringify([`MRR ₹${totalMrr.toFixed(0)}`, `${clients.length} clients`, `${renewingSoon} renewing soon`]),
      period,
    },
  })

  return {
    actionId: "agency.weekly_client_health_report",
    status: "ok",
    count: 1,
    details: { reportId: report.id, period, activeClients: clients.length, totalMrr, totalMargin, renewingSoon },
  }
}

// ════════════════════════════════════════════════════════════════════════════
// Internal helpers
// ════════════════════════════════════════════════════════════════════════════

// Cache of "internal" reminder rule IDs — we create these on first use so the
// ReminderDispatch rows have a valid reminderRuleId foreign key. Without a
// real ReminderRule row, the FK constraint fails.
const internalRuleCache = new Map<string, string>()
async function getOrCreateInternalRuleId(
  tenantId: string,
  ruleKey: string,
  ruleName: string
): Promise<string> {
  const cacheKey = `${tenantId}:${ruleKey}`
  if (internalRuleCache.has(cacheKey)) return internalRuleCache.get(cacheKey)!

  // Look up by name (rules created on prior runs)
  let rule = await db.reminderRule.findFirst({
    where: { tenantId, name: ruleName },
    select: { id: true },
  })
  if (!rule) {
    rule = await db.reminderRule.create({
      data: {
        tenantId,
        name: ruleName,
        industryType: "internal",
        triggerType: "time_based",
        triggerConfig: JSON.stringify({ internalRuleKey: ruleKey, source: "industry-proactive" }),
        messageTemplate: "Internal rule for industry-proactive dispatches.",
        channel: "whatsapp",
        isActive: true,
      },
    })
  }
  internalRuleCache.set(cacheKey, rule.id)
  return rule.id
}

function getISOWeek(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  const dayNum = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1))
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
}
