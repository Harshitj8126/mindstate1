// src/lib/r1-receptionist/vertical-configs.ts
//
// R1 Receptionist — Per-Vertical Configuration System.
//
// This file provides per-vertical training for R1 Receptionist:
//   - Intent templates (examples for each intent, per vertical)
//   - System prompt context (what R1 should know about each business type)
//   - Response suggestions (how R1 should respond for each vertical)
//   - Key intents (which intents are most relevant for each vertical)
//   - Key tools (which service functions R1 can call for each vertical)
//
// Used by:
//   - intent-detector.ts (injects per-vertical examples into the LLM prompt)
//   - conversation-manager.ts (injects per-vertical context into ragQuery)
//   - business-context-loader.ts (loads the tenant's actual business data)
//
// The 10 verticals (matching tenant.businessType):
//   retail (kirana), restaurant, medical_store (pharmacy + clinic),
//   salon, electronics, coaching, real_estate, auto_service, travel, agency
//
// PRD §11 — Per-Vertical Configuration table maps each vertical to its
// specialization, key intents, and key tools.

// ─── Per-vertical intent templates ────────────────────────────────────────────
// Each vertical has a set of intent examples that help the LLM classify
// customer messages more accurately. The examples are injected into the
// intent detector's system prompt as few-shot examples.

export interface VerticalIntentTemplate {
  intent: string
  examples: string[]
  suggestedResponse?: string
}

export interface VerticalConfig {
  vertical: string
  displayName: string
  // What R1 should know about this business type (injected into the system
  // prompt for the intent detector + ragQuery)
  systemContext: string
  // Intent examples for few-shot classification
  intentTemplates: VerticalIntentTemplate[]
  // Which intents are most relevant (others are less likely)
  primaryIntents: string[]
  // Which service functions R1 can call (informational — the actual calls
  // are in the per-vertical rule files)
  keyTools: string[]
  // The booking model for this vertical (if any) — informational
  bookingModel?: string
  // The order model for this vertical (if any) — informational
  orderModel?: string
  // The per-vertical customer model (informational — the bridge is in
  // the business-context-loader)
  customerModel?: string
}

// ─── All 10 vertical configurations ───────────────────────────────────────────

const VERTICAL_CONFIGS: Record<string, VerticalConfig> = {
  // ─── 1. Retail / Kirana ─────────────────────────────────────────────────────
  retail: {
    vertical: "retail",
    displayName: "Kirana / Retail Store",
    systemContext:
      "This is a kirana (Indian grocery store) or retail store. The business sells FMCG products, staples (rice, dal, flour), dairy, snacks, beverages, household items. Customers order by specifying product names + quantities (e.g. '2kg jeera rice', '1 liter milk'). Prices are in INR per unit. The store may offer home delivery via Porter. UPI payment is common.",
    intentTemplates: [
      {
        intent: "order",
        examples: [
          "I want 2kg jeera rice and 1kg toor dal",
          "send me 5 liters of amul milk",
          "do you have toor dal?",
          "1kg sugar and 500g tea",
          "deliver 2 packets of biscuits",
          "I need 1kg salt, 2kg rice, and 500g turmeric",
          "mujhe 2 kilo chini chahiye",
        ],
        suggestedResponse: "I can help you place an order! Here's what I found in our catalog...",
      },
      {
        intent: "status_check",
        examples: [
          "where is my order?",
          "track my delivery",
          "order status",
          "mera order kahan hai?",
        ],
        suggestedResponse: "Let me check the status of your most recent order...",
      },
      {
        intent: "faq",
        examples: [
          "what are your hours?",
          "do you deliver to my area?",
          "what is the minimum order?",
          "do you accept UPI?",
        ],
        suggestedResponse: "Let me check that for you...",
      },
      {
        intent: "price_inquiry",
        examples: [
          "what is the price of rice?",
          "how much for 1kg toor dal?",
          "atta kitne ka hai?",
        ],
        suggestedResponse: "Let me look up the current prices...",
      },
    ],
    primaryIntents: ["order", "status_check", "faq", "greeting"],
    keyTools: ["searchCatalog", "addItemToCart", "computeCartTotals", "initiateCheckout", "generateUPILink"],
    bookingModel: null,
    orderModel: "MarketplaceOrder (via ASSET) / OrderEvent (via POS)",
    customerModel: "Customer + AssetConsumer",
  },

  // ─── 2. Restaurant ──────────────────────────────────────────────────────────
  restaurant: {
    vertical: "restaurant",
    displayName: "Restaurant",
    systemContext:
      "This is a restaurant. The business has a menu with items (veg/non-veg/jain), daily specials, and may offer dine-in, takeaway, and delivery. Customers can place food orders, book tables/reservations, and ask about menu items, specials, and wait times. Prices are per plate/portion.",
    intentTemplates: [
      {
        intent: "order",
        examples: [
          "I want to order 2 paneer butter masala and 5 naan",
          "send me 1 biryani and 2 raita",
          "can I get 1 veg thali?",
          "1 chicken tikka + 2 rumali roti",
          "mujhe 2 dosa aur 1 idli chahiye",
        ],
        suggestedResponse: "I can help you place an order! Here's what's on our menu...",
      },
      {
        intent: "booking",
        examples: [
          "book a table for 4 tonight at 8pm",
          "I want to reserve a table for tomorrow 1pm",
          "do you have a table for 6 on Saturday?",
          "table for 2 please",
        ],
        suggestedResponse: "I can help you book a table! Let me check availability...",
      },
      {
        intent: "faq",
        examples: [
          "what are today's specials?",
          "is the restaurant open now?",
          "do you have veg options?",
          "what is your delivery radius?",
        ],
        suggestedResponse: "Let me check that for you...",
      },
      {
        intent: "status_check",
        examples: ["where is my food?", "how long for my order?", "is my order ready?"],
        suggestedResponse: "Let me check your order status...",
      },
    ],
    primaryIntents: ["order", "booking", "status_check", "faq", "greeting"],
    keyTools: ["createReservation", "createOrder", "listMenuItems"],
    bookingModel: "RestReservation",
    orderModel: "RestOrder",
    customerModel: "RestGuestProfile",
  },

  // ─── 3. Medical Store (Pharmacy + Clinic) ──────────────────────────────────
  medical_store: {
    vertical: "medical_store",
    displayName: "Medical Store / Pharmacy",
    systemContext:
      "This is a medical store / pharmacy. The business sells OTC medicines, prescription drugs, and medical supplies. Some medicines require a prescription (Schedule H/H1/X). The business may also be a clinic (when subType='clinic') with doctors offering consultations. Customers ask about medicine availability, prices, prescriptions, and may book doctor appointments (if clinic).",
    intentTemplates: [
      {
        intent: "order",
        examples: [
          "do you have paracetamol 500mg?",
          "I need 1 strip of crocin",
          "send me 2 boxes of face masks",
          "mujhe dolo 650 chahiye 2 strip",
          "I need a cough syrup",
        ],
        suggestedResponse: "Let me check if we have that in stock...",
      },
      {
        intent: "booking",
        examples: [
          "I want to book an appointment with the doctor",
          "can I see Dr. Sharma tomorrow?",
          "book a consultation for today evening",
          "doctor se milna hai kal",
        ],
        suggestedResponse: "I can help you book a doctor's appointment! Let me check available slots...",
      },
      {
        intent: "faq",
        examples: [
          "do you accept prescriptions?",
          "is the doctor available today?",
          "do you have home delivery?",
          "what are your timings?",
        ],
        suggestedResponse: "Let me check that for you...",
      },
      {
        intent: "prescription_upload",
        examples: [
          "I have a prescription to upload",
          "here is my doctor's prescription",
          "can you verify my prescription?",
        ],
        suggestedResponse: "Please share a clear photo of your prescription...",
      },
    ],
    primaryIntents: ["order", "booking", "faq", "greeting"],
    keyTools: ["searchCatalog", "addItemToCart", "initiateCheckout", "bookSlot (clinic)", "capturePrescription"],
    bookingModel: "ClinicAppointment (when subType='clinic')",
    orderModel: "MedDeliveryOrder / MarketplaceOrder (via ASSET)",
    customerModel: "Contact + Customer",
  },

  // ─── 4. Salon ───────────────────────────────────────────────────────────────
  salon: {
    vertical: "salon",
    displayName: "Salon & Beauty",
    systemContext:
      "This is a salon or beauty parlor. The business offers services like haircuts, coloring, facials, spa, bridal makeup, etc. Customers book appointments with specific stylists, ask about service prices, and may join a waitlist when fully booked. Services have durations (30/60/90 min) and may have gender-specific pricing.",
    intentTemplates: [
      {
        intent: "booking",
        examples: [
          "book a haircut for tomorrow 3pm",
          "I want to schedule an appointment for a facial",
          "any slots today for hair coloring?",
          "can I book a spa for Saturday?",
          "book a haircut with Priya",
          "kal sham ko appointment booking karna hai",
        ],
        suggestedResponse: "I can help you book an appointment! Here are the available slots...",
      },
      {
        intent: "waitlist",
        examples: [
          "any cancellations for tomorrow?",
          "add me to the waitlist",
          "notify me if a slot opens",
        ],
        suggestedResponse: "I'll add you to the waitlist. You'll get a notification if a slot opens.",
      },
      {
        intent: "faq",
        examples: [
          "how much for a haircut?",
          "what services do you offer?",
          "do you do bridal makeup?",
          "who is your best stylist?",
        ],
        suggestedResponse: "Let me look up our services and prices...",
      },
      {
        intent: "status_check",
        examples: ["what time is my appointment?", "when is my next booking?"],
        suggestedResponse: "Let me check your upcoming appointment...",
      },
    ],
    primaryIntents: ["booking", "waitlist", "faq", "status_check", "greeting"],
    keyTools: ["getAvailability", "bookAppointment", "addToWaitlist", "scheduleAppointmentReminders", "scoreNoShowRisk"],
    bookingModel: "SalonAppointment",
    orderModel: "SalonInvoice (for products)",
    customerModel: "SalonCustomer",
  },

  // ─── 5. Electronics ────────────────────────────────────────────────────────
  electronics: {
    vertical: "electronics",
    displayName: "Electronics Dealer",
    systemContext:
      "This is an electronics dealer. The business sells products like TVs, refrigerators, ACs, washing machines, mobiles, laptops, etc. Products have warranties, MRP, and may offer EMI options. Customers ask about product availability, prices, warranty, service requests, and installation. The business may also offer AMC (Annual Maintenance Contracts).",
    intentTemplates: [
      {
        intent: "order",
        examples: [
          "do you have a 55 inch Samsung TV?",
          "I want to buy a 1.5 ton AC",
          "what is the price of an LG washing machine?",
          "mujhe ek laptop chahiye",
        ],
        suggestedResponse: "Let me check our catalog for that product...",
      },
      {
        intent: "service_request",
        examples: [
          "my AC is not cooling",
          "I need a service request for my washing machine",
          "my TV screen is flickering",
          "warranty claim for my refrigerator",
        ],
        suggestedResponse: "I can help you create a service request. Let me look up your purchase...",
      },
      {
        intent: "faq",
        examples: [
          "what brands do you carry?",
          "do you offer EMI?",
          "what is the warranty on this product?",
          "do you offer installation?",
        ],
        suggestedResponse: "Let me check that for you...",
      },
      {
        intent: "warranty_check",
        examples: ["is my product under warranty?", "check warranty status for my TV", "warranty valid hai ki nahi?"],
        suggestedResponse: "Let me check your warranty status...",
      },
    ],
    primaryIntents: ["order", "service_request", "faq", "warranty_check", "greeting"],
    keyTools: ["searchCatalog", "addItemToCart", "initiateCheckout", "createServiceRequest", "getWarrantyStatus"],
    bookingModel: "ElecInstallBooking / ElecServiceRequest",
    orderModel: "ElecSale / MarketplaceOrder (via ASSET)",
    customerModel: "Customer + ElecCustomerLtv",
  },

  // ─── 6. Coaching ───────────────────────────────────────────────────────────
  coaching: {
    vertical: "coaching",
    displayName: "Coaching Institute",
    systemContext:
      "This is a coaching institute / tuition center. The business offers courses in batches (e.g. 10th class, 12th science, JEE prep, NEET prep). Students/parents ask about courses, batches, fees, admissions, schedules, and may enroll. Admissions may require parent OTP verification. The institute may have multiple branches.",
    intentTemplates: [
      {
        intent: "booking",
        examples: [
          "I want to enroll my child in 10th class batch",
          "admission for JEE preparation",
          "what courses do you offer?",
          "batch kab shuru ho raha hai?",
          "I want to join the NEET batch",
        ],
        suggestedResponse: "I can help you with admission! Here are our active batches...",
      },
      {
        intent: "faq",
        examples: [
          "what is the fee structure?",
          "who are the teachers?",
          "what is the timing?",
          "do you have a branch in [area]?",
          "scholarship available?",
        ],
        suggestedResponse: "Let me check that for you...",
      },
      {
        intent: "status_check",
        examples: [
          "what is my child's attendance?",
          "when is the next exam?",
          "fees ka kya status hai?",
        ],
        suggestedResponse: "Let me look that up...",
      },
    ],
    primaryIntents: ["booking", "faq", "status_check", "greeting"],
    keyTools: ["listBatches", "createAdmission", "sendOtp", "verifyOtp", "enrollAdmission", "createLead"],
    bookingModel: "CoachAdmission",
    orderModel: "CoachingFeeRecord + UniversalInvoice",
    customerModel: "CoachLead → CoachingStudent",
  },

  // ─── 7. Real Estate ────────────────────────────────────────────────────────
  real_estate: {
    vertical: "real_estate",
    displayName: "Real Estate",
    systemContext:
      "This is a real estate agency. The business has properties for sale/rent (apartments, villas, plots, commercial). Customers ask about available properties, prices, locations, site visits, and may book visits or make purchase bookings. Leads are tracked in a CRM pipeline.",
    intentTemplates: [
      {
        intent: "booking",
        examples: [
          "I want to book a site visit for the 3BHK in Whitefield",
          "can I see the property tomorrow?",
          "schedule a visit for the apartment",
          "property dekhna hai kal",
        ],
        suggestedResponse: "I can help you schedule a site visit! Let me check available properties...",
      },
      {
        intent: "property_search",
        examples: [
          "do you have any 2BHK in Koramangala?",
          "show me properties under 50 lakhs",
          "any ready-to-move apartments?",
          "commercial space available?",
        ],
        suggestedResponse: "Let me search our available properties...",
      },
      {
        intent: "faq",
        examples: [
          "what areas do you cover?",
          "do you help with home loans?",
          "RERA registered?",
          "what is the price per sqft?",
        ],
        suggestedResponse: "Let me check that for you...",
      },
    ],
    primaryIntents: ["booking", "property_search", "faq", "greeting"],
    keyTools: ["createLead", "createBooking", "scheduleSiteVisit", "matchLeadToProperties"],
    bookingModel: "CrmSiteVisit (tour) + CrmBooking (purchase)",
    orderModel: "CrmPaymentPlan + CrmDemandLetter",
    customerModel: "CrmLead",
  },

  // ─── 8. Auto Service ──────────────────────────────────────────────────────
  auto_service: {
    vertical: "auto_service",
    displayName: "Auto Service Centre",
    systemContext:
      "This is an auto service center / garage. The business offers car/bike servicing, repairs, AMC, and periodic maintenance. Customers book service appointments (by date + time slot), ask about service status, and may get cost estimates. Vehicles are tracked by registration number.",
    intentTemplates: [
      {
        intent: "booking",
        examples: [
          "book a service for my car tomorrow",
          "I want to schedule an oil change",
          "service booking for Saturday morning",
          "gaadi ki service karwani hai",
        ],
        suggestedResponse: "I can help you book a service! Let me check available slots...",
      },
      {
        intent: "status_check",
        examples: ["what is the status of my car service?", "is my car ready?", "service ho gaya ki nahi?"],
        suggestedResponse: "Let me check your service status...",
      },
      {
        intent: "faq",
        examples: ["how much for a periodic service?", "do you pick up the car?", "what is included in the service?"],
        suggestedResponse: "Let me check that for you...",
      },
      {
        intent: "get_quote",
        examples: ["estimate for brake pad replacement", "how much for AC repair?", "quote for clutch change"],
        suggestedResponse: "Let me generate an estimate for you...",
      },
    ],
    primaryIntents: ["booking", "status_check", "faq", "get_quote", "greeting"],
    keyTools: ["createBooking", "getAvailableSlots", "parseBookingFromText", "createEstimate"],
    bookingModel: "AutoServiceBooking",
    orderModel: "AutoJobCard + UniversalInvoice",
    customerModel: "AutoVehicle.ownerPhone + AutoLoyaltyCard",
  },

  // ─── 9. Travel ────────────────────────────────────────────────────────────
  travel: {
    vertical: "travel",
    displayName: "Travel Agency",
    systemContext:
      "This is a travel agency. The business offers tour packages, itineraries, and customized travel plans. Customers ask about destinations, package prices, availability, and may book packages. Bookings track travel dates, number of adults/children, and payment status.",
    intentTemplates: [
      {
        intent: "booking",
        examples: [
          "I want to book the Goa 3N/4D package",
          "book a trip to Kerala for 2 adults",
          "customize a package for Manali",
          "travel package book karna hai",
        ],
        suggestedResponse: "I can help you book a travel package! Let me check availability...",
      },
      {
        intent: "package_search",
        examples: [
          "do you have any Goa packages?",
          "show me honeymoon packages",
          "any international trips?",
          "family package for Ooty",
        ],
        suggestedResponse: "Let me search our available packages...",
      },
      {
        intent: "faq",
        examples: [
          "what is included in the package?",
          "do you arrange flights?",
          "what is the cancellation policy?",
          "visa support?",
        ],
        suggestedResponse: "Let me check that for you...",
      },
    ],
    primaryIntents: ["booking", "package_search", "faq", "greeting"],
    keyTools: ["listItineraries", "createTravelBooking", "createTravelCustomer"],
    bookingModel: "TravelBooking",
    orderModel: "TravelBooking.paidAmount",
    customerModel: "TravelCustomer",
  },

  // ─── 10. Agency ────────────────────────────────────────────────────────────
  agency: {
    vertical: "agency",
    displayName: "Digital Agency",
    systemContext:
      "This is a digital agency that resells MindStack AI subscriptions to clients. The agency manages a roster of clients (restaurants, salons, stores, etc.). R1 for an agency should primarily answer FAQs about the agency's services + capture leads from potential new clients. There are no booking or order flows — just lead capture.",
    intentTemplates: [
      {
        intent: "faq",
        examples: [
          "what services do you offer?",
          "how much does it cost?",
          "can you build a website for my business?",
          "do you do digital marketing?",
        ],
        suggestedResponse: "Let me tell you about our services...",
      },
      {
        intent: "lead_capture",
        examples: [
          "I want to hire you for my restaurant",
          "I need a chatbot for my store",
          "interested in your services",
          "can you contact me?",
        ],
        suggestedResponse: "I'd love to help! Let me capture your details...",
      },
    ],
    primaryIntents: ["faq", "lead_capture", "greeting"],
    keyTools: ["createAgencyClient", "listClients"],
    bookingModel: null,
    orderModel: null,
    customerModel: "AgencyClient",
  },

  // ─── 11. MSME (catch-all for small businesses) ─────────────────────────────
  msme: {
    vertical: "msme",
    displayName: "MSME / Small Business",
    systemContext:
      "This is a small business / MSME. The business type may be manufacturing, trading, or services. R1 should answer FAQs from the knowledge base + escalate to the owner for anything that requires business-specific knowledge.",
    intentTemplates: [
      {
        intent: "faq",
        examples: ["what are your hours?", "where are you located?", "what do you do?", "how to contact you?"],
        suggestedResponse: "Let me check that for you...",
      },
    ],
    primaryIntents: ["faq", "greeting", "escalation"],
    keyTools: [],
    bookingModel: null,
    orderModel: null,
    customerModel: "Customer",
  },

  // ─── 12. Other (catch-all) ─────────────────────────────────────────────────
  other: {
    vertical: "other",
    displayName: "Other Business",
    systemContext:
      "This is a business with a custom sector. R1 should answer FAQs from the knowledge base + escalate to the owner for anything business-specific.",
    intentTemplates: [
      {
        intent: "faq",
        examples: ["what are your hours?", "where are you located?", "what services do you offer?"],
        suggestedResponse: "Let me check that for you...",
      },
    ],
    primaryIntents: ["faq", "greeting", "escalation"],
    keyTools: [],
    bookingModel: null,
    orderModel: null,
    customerModel: "Customer",
  },
}

// ─── Get the vertical config for a business type ──────────────────────────────

export function getVerticalConfig(businessType: string): VerticalConfig {
  return VERTICAL_CONFIGS[businessType] || VERTICAL_CONFIGS["other"]
}

// ─── Build the per-vertical intent examples string for the intent detector ─────
// Returns a formatted string with examples for each intent, specific to the
// vertical. Injected into the intent detector's system prompt.

export function getVerticalIntentExamples(businessType: string): string {
  const config = getVerticalConfig(businessType)
  if (!config || config.intentTemplates.length === 0) return ""

  const lines: string[] = []
  for (const template of config.intentTemplates) {
    lines.push(`\n${template.intent}:`)
    for (const example of template.examples) {
      lines.push(`  - "${example}"`)
    }
  }
  return `\n\nExamples for ${config.displayName}:\n${lines.join("\n")}`
}

// ─── Build the per-vertical system context string for the intent detector ─────
// Returns the vertical-specific context that's injected into the intent
// detector's system prompt so the LLM understands the business type.

export function getVerticalSystemContext(businessType: string): string {
  const config = getVerticalConfig(businessType)
  return config ? config.systemContext : ""
}

// ─── Check if a vertical supports booking ─────────────────────────────────────

export function supportsBooking(businessType: string): boolean {
  const config = getVerticalConfig(businessType)
  return config?.bookingModel !== null && config?.bookingModel !== undefined
}

// ─── Check if a vertical supports ordering ───────────────────────────────────

export function supportsOrdering(businessType: string): boolean {
  const config = getVerticalConfig(businessType)
  return config?.orderModel !== null && config?.orderModel !== undefined
}

// ─── Get all configured verticals ─────────────────────────────────────────────

export function getAllVerticals(): string[] {
  return Object.keys(VERTICAL_CONFIGS)
}

// ─── Get verticals that support booking ──────────────────────────────────────

export function getBookingVerticals(): string[] {
  return Object.entries(VERTICAL_CONFIGS)
    .filter(([, config]) => config.bookingModel)
    .map(([key]) => key)
}

// ─── Get verticals that support ordering ─────────────────────────────────────

export function getOrderingVerticals(): string[] {
  return Object.entries(VERTICAL_CONFIGS)
    .filter(([, config]) => config.orderModel)
    .map(([key]) => key)
}
