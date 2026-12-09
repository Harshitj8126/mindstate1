// ─────────────────────────────────────────────────────────────────────────────
// gst-config.ts — Per-business-type GST configuration for India.
// ─────────────────────────────────────────────────────────────────────────────
// Each business type has different GST rules per the GST Act 2017. This module
// centralizes the rules so the universal invoice engine + GSTR-1 exporter can
// apply them correctly.
//
// Business types covered (per MindStack Tenant.businessType):
//   restaurant, medical_store, retail (kirana), salon, coaching, electronics,
//   auto_service, travel, real_estate, agency
//
// Each config includes:
//   - defaultGstRate       — the most common GST rate for this business type
//   - sacCode              — Service Accounting Code for services
//   - commonHsnCodes       — HSN codes for typical products
//   - exemptItems          — items with 0% GST (e.g. books, unbranded food)
//   - compositionSchemeRate — rate if business is under composition scheme
//   - reverseChargeApplies — RCM applies to certain categories
//   - eInvoiceThreshold    — turnover threshold for e-invoice mandate
//   - defaultInvoicePrefix — e.g. "INV" for kirana, "SALON" for salon, "BILL" for restaurant
//   - requiresHSNOnInvoice — HSN/SAC must be printed on invoice (≥ ₹1.5L B2B / ≥ ₹50K B2C)
//   - requiresPlaceOfSupply — for services, place-of-supply determination
//
// References:
//   - GST Act 2017 + CBIC notifications
//   - GST rate schedule (cbic-gst.gov.in)
//   - HSN/SAC search (services.gov.in)
//   - PRD §5.2 (salon) + kirana-gst.ts (existing kirana implementation)
// ─────────────────────────────────────────────────────────────────────────────

export type BusinessType =
  | "restaurant"
  | "medical_store"
  | "retail"        // kirana
  | "salon"
  | "coaching"
  | "electronics"
  | "auto_service"
  | "travel"
  | "real_estate"
  | "agency"

export interface GstConfig {
  businessType: BusinessType
  defaultGstRate: number        // %
  defaultSacCode: string         // SAC for services
  commonHsnCodes: Record<string, { hsn: string; rate: number; description: string }>
  exemptItems: string[]         // item names that are GST-exempt
  compositionSchemeRate: number // % — composition scheme (1% or 5%)
  reverseChargeApplies: boolean  // RCM (reverse charge mechanism)
  eInvoiceThreshold: number     // ₹ turnover for e-invoice mandate (currently ₹5 Cr)
  defaultInvoicePrefix: string   // INV | SALON | KOT | MED | BILL | ELEC | AUTO | TRAV | RE | AGENCY
  requiresHSNOnInvoice: boolean
  requiresPlaceOfSupply: boolean
  // Industry-specific
  hasServiceCharge: boolean      // restaurants add 5-10% service charge
  hasCess: boolean               // sin goods + luxury items
  hasAbatement: boolean          // tour operators get 70% abatement
  abatementPct?: number         // % of value treated as input cost
  // Per-business-type notes for the PDF footer
  complianceNotes: string
}

// ─── Per-business-type configurations ────────────────────────────────────────

const RESTAURANT_CONFIG: GstConfig = {
  businessType: "restaurant",
  defaultGstRate: 5,           // 5% on regular restaurant food (no AC + non-alcohol)
  defaultSacCode: "996331",    // SAC for restaurant services
  commonHsnCodes: {
    "Food (non-AC restaurant)": { hsn: "9963", rate: 5, description: "Restaurant service — non-AC, no liquor" },
    "Food (AC restaurant)": { hsn: "9963", rate: 18, description: "Restaurant service — AC or liquor licensed" },
    "Beverages (tea/coffee)": { hsn: "2101", rate: 5, description: "Tea/coffee preparation" },
    "Mineral water": { hsn: "2201", rate: 18, description: "Bottled water" },
    "Sweets/ Namkeen": { hsn: "2106", rate: 5, description: "Indian sweets + namkeen (≤ ₹500/sale exempt)" },
    "Takeaway food": { hsn: "9963", rate: 5, description: "Takeaway from restaurant" },
  },
  exemptItems: ["unbranded food items < ₹500 per sale", "prasad", "kachi ghani oil"],
  compositionSchemeRate: 5,    // Restaurants under composition: 5% (no ITC)
  reverseChargeApplies: false,
  eInvoiceThreshold: 5_00_00_000, // ₹5 Cr
  defaultInvoicePrefix: "KOT",  // Kitchen Order Ticket prefix
  requiresHSNOnInvoice: true,
  requiresPlaceOfSupply: true,
  hasServiceCharge: true,
  hasCess: false,
  hasAbatement: false,
  complianceNotes: "5% GST on non-AC restaurant food; 18% GST on AC restaurants or those with liquor licence. Composition scheme available at 5%.",
}

const MEDICAL_STORE_CONFIG: GstConfig = {
  businessType: "medical_store",
  defaultGstRate: 12,
  defaultSacCode: "9987",      // SAC for pharmacy services
  commonHsnCodes: {
    "Allopathic medicines (formulations)": { hsn: "3004", rate: 12, description: "Branded generic formulations" },
    "Ayurvedic medicines": { hsn: "3003", rate: 12, description: "Ayurvedic + Unani + Siddha" },
    "Surgical instruments": { hsn: "9018", rate: 12, description: "Medical/surgical instruments" },
    "Bandages/dressings": { hsn: "3005", rate: 12, description: "Wadding, gauze, bandages" },
    "Orthopaedic appliances": { hsn: "9021", rate: 12, description: "Orthopaedic + fracture appliances" },
    "Blood pressure monitors": { hsn: "9018", rate: 12, description: "Medical devices" },
    "Glucometers + strips": { hsn: "9027", rate: 12, description: "Diagnostic devices" },
    "Sanitizer (alcohol-based)": { hsn: "3808", rate: 18, description: "Hand sanitizers (post-COVID)" },
    "Face masks (surgical)": { hsn: "6307", rate: 5, description: "Surgical masks (COVID relief)" },
    "Vitamins + supplements": { hsn: "3004", rate: 12, description: "Vitamin + mineral supplements" },
    "Insulin + injections": { hsn: "3004", rate: 12, description: "Insulin + life-saving injectables" },
  },
  exemptItems: ["contraceptives (Nirodh)", "anti-TB drugs", "anti-leprosy drugs", "insulin distributed under govt schemes"],
  compositionSchemeRate: 1,   // Medical stores under composition: 1% of turnover
  reverseChargeApplies: false,
  eInvoiceThreshold: 5_00_00_000,
  defaultInvoicePrefix: "MED",
  requiresHSNOnInvoice: true,
  requiresPlaceOfSupply: true,
  hasServiceCharge: false,
  hasCess: false,
  hasAbatement: false,
  complianceNotes: "12% GST on most drugs (HSN 3003/3004). Surgical masks at 5%. Hand sanitizers at 18%. Batch + expiry mandatory on invoice per Drugs & Cosmetics Act.",
}

const RETAIL_KIRANA_CONFIG: GstConfig = {
  businessType: "retail",
  defaultGstRate: 5,           // Kirana = mostly 5% on staples
  defaultSacCode: "9982",      // SAC for retail sale of goods
  commonHsnCodes: {
    "Rice + wheat (branded packaged)": { hsn: "1006", rate: 5, description: "Branded cereals ≤ ₹500/sale exempt" },
    "Rice + wheat (loose)": { hsn: "1006", rate: 0, description: "Unbranded/loose — exempt" },
    "Atta (loose)": { hsn: "1101", rate: 0, description: "Loose atta — exempt" },
    "Atta (branded packaged)": { hsn: "1101", rate: 5, description: "Branded packaged atta" },
    "Pulses (loose)": { hsn: "0713", rate: 0, description: "Loose pulses — exempt" },
    "Pulses (branded packaged)": { hsn: "0713", rate: 5, description: "Branded packaged pulses" },
    "Milk (loose)": { hsn: "0401", rate: 0, description: "Loose milk — exempt" },
    "Milk (packaged)": { hsn: "0401", rate: 5, description: "Packaged milk" },
    "Edible oil (unbranded)": { hsn: "1511", rate: 5, description: "Unbranded edible oils" },
    "Edible oil (branded)": { hsn: "1511", rate: 5, description: "Branded edible oils" },
    "Salt": { hsn: "2501", rate: 0, description: "Common salt — exempt" },
    "Sugar (loose)": { hsn: "1701", rate: 0, description: "Loose sugar — exempt" },
    "Sugar (branded)": { hsn: "1701", rate: 5, description: "Branded packaged sugar" },
    "Tea (loose)": { hsn: "0902", rate: 0, description: "Loose tea leaves — exempt" },
    "Tea (branded)": { hsn: "0902", rate: 5, description: "Branded packaged tea" },
    "Biscuits (≤ ₹100/pack)": { hsn: "1905", rate: 5, description: "Low-cost biscuits — 5%" },
    "Biscuits (> ₹100/pack)": { hsn: "1905", rate: 18, description: "Premium biscuits — 18%" },
    "Soap (toilet)": { hsn: "3401", rate: 18, description: "Toilet soap" },
    "Detergent powder": { hsn: "3402", rate: 18, description: "Detergents + cleaning prep" },
    "Toothpaste": { hsn: "3306", rate: 18, description: "Dentifrices" },
    "Shampoo": { hsn: "3305", rate: 18, description: "Hair care preparations" },
    "Matchbox": { hsn: "3605", rate: 5, description: "Safety matches" },
    "Candles": { hsn: "3406", rate: 5, description: "Candles" },
    "Notebooks + printed books": { hsn: "4901", rate: 0, description: "Books — exempt" },
    "Newspaper": { hsn: "4902", rate: 0, description: "Newspapers — exempt" },
    "Pens + pencils": { hsn: "9608", rate: 18, description: "Ball-point + fountain pens" },
    "Plastic containers": { hsn: "3923", rate: 18, description: "Plastic articles for storage" },
    "Aluminium foil": { hsn: "7615", rate: 18, description: "Aluminium household articles" },
    "Incense sticks (agarbatti)": { hsn: "3307", rate: 18, description: "Agarbatti" },
    "Kerosene (ration)": { hsn: "2710", rate: 0, description: "PDS kerosene — exempt" },
    "LPG cylinder (subsidized)": { hsn: "2711", rate: 5, description: "Domestic LPG (subsidized)" },
    "LPG cylinder (commercial)": { hsn: "2711", rate: 18, description: "Commercial LPG" },
  },
  exemptItems: ["loose rice", "loose atta", "loose pulses", "loose milk", "loose sugar", "common salt", "books", "newspaper", "kachi ghani oil", "unbranded food items < ₹500 per sale"],
  compositionSchemeRate: 1,   // Composition: 1% of turnover for traders
  reverseChargeApplies: false,
  eInvoiceThreshold: 5_00_00_000,
  defaultInvoicePrefix: "INV",
  requiresHSNOnInvoice: true,
  requiresPlaceOfSupply: true,
  hasServiceCharge: false,
  hasCess: false,
  hasAbatement: false,
  complianceNotes: "5% GST on most branded staples (rice/atta/pulses/milk/edible oil/sugar). 18% on FMCG (soaps/detergents/toothpaste/shampoo). Loose grains exempt.",
}

const SALON_CONFIG: GstConfig = {
  businessType: "salon",
  defaultGstRate: 18,
  defaultSacCode: "9972",     // SAC for beauty treatment services
  commonHsnCodes: {
    "Haircut + Style": { hsn: "9972", rate: 18, description: "Hair services" },
    "Hair Colour": { hsn: "9972", rate: 18, description: "Hair color services" },
    "Facial": { hsn: "9972", rate: 18, description: "Facial + skin services" },
    "Manicure/Pedicure": { hsn: "9972", rate: 18, description: "Nail services" },
    "Bridal Makeup": { hsn: "9972", rate: 18, description: "Bridal + party makeup" },
    "Threading": { hsn: "9972", rate: 18, description: "Threading + waxing" },
    "Spa + Body treatments": { hsn: "9993", rate: 18, description: "Spa + wellness services" },
    // Retail products sold at POS
    "Shampoo (retail)": { hsn: "3305", rate: 18, description: "Retail hair care" },
    "Conditioner (retail)": { hsn: "3305", rate: 18, description: "Retail conditioner" },
    "Hair color tube (retail)": { hsn: "3305", rate: 18, description: "Retail hair color" },
    "Nail polish (retail)": { hsn: "3304", rate: 18, description: "Retail nail polish" },
  },
  exemptItems: [], // No exemptions for salon services
  compositionSchemeRate: 1,  // Composition: 1% for service providers
  reverseChargeApplies: false,
  eInvoiceThreshold: 5_00_00_000,
  defaultInvoicePrefix: "SALON",
  requiresHSNOnInvoice: true,
  requiresPlaceOfSupply: true,
  hasServiceCharge: false,
  hasCess: false,
  hasAbatement: false,
  complianceNotes: "18% GST on salon services (SAC 9972). Composition scheme available at 1% for small salons. Requires GSTIN + SAC code on invoice.",
}

const COACHING_CONFIG: GstConfig = {
  businessType: "coaching",
  defaultGstRate: 18,
  defaultSacCode: "9992",     // SAC for educational services (private coaching)
  commonHsnCodes: {
    "Private coaching (test prep)": { hsn: "9992", rate: 18, description: "JEE/NEET/UPSC coaching" },
    "Vocational training": { hsn: "9992", rate: 18, description: "Skill development (private)" },
    "Online courses (pre-recorded)": { hsn: "9992", rate: 18, description: "E-learning courses" },
    "Live online classes": { hsn: "9992", rate: 18, description: "Live online tutoring" },
    "Study material (printed)": { hsn: "4901", rate: 0, description: "Books — exempt" },
  },
  exemptItems: [
    "pre-school education",
    "education up to higher secondary (CBSE/ICSE/state board)",
    "curriculum-based school education",
    "government-recognised vocational courses",
    "National Skill Development Corporation (NSDC) certified courses",
    "study material (printed books)",
  ],
  compositionSchemeRate: 1,  // Composition: 1% for service providers
  reverseChargeApplies: false,
  eInvoiceThreshold: 5_00_00_000,
  defaultInvoicePrefix: "COACH",
  requiresHSNOnInvoice: false,
  requiresPlaceOfSupply: true,
  hasServiceCharge: false,
  hasCess: false,
  hasAbatement: false,
  complianceNotes: "18% GST on private coaching + online courses (SAC 9992). School education + govt-recognized courses exempt. Printed books exempt.",
}

const ELECTRONICS_CONFIG: GstConfig = {
  businessType: "electronics",
  defaultGstRate: 18,
  defaultSacCode: "9987",    // SAC for repair + installation services
  commonHsnCodes: {
    "Smartphones": { hsn: "8517", rate: 18, description: "Mobile phones + accessories" },
    "Laptops + desktops": { hsn: "8471", rate: 18, description: "Computers + laptops" },
    "Television": { hsn: "8528", rate: 18, description: "TVs (LED/LCD/plasma)" },
    "Refrigerator": { hsn: "8418", rate: 18, description: "Refrigerators + freezers" },
    "Air conditioner": { hsn: "8415", rate: 28, description: "ACs (split/window)" },
    "Washing machine": { hsn: "8450", rate: 18, description: "Household washing machines" },
    "Microwave oven": { hsn: "8516", rate: 18, description: "Microwave ovens" },
    "Water heater + geyser": { hsn: "8516", rate: 18, description: "Electric water heaters" },
    "Mixer + grinder": { hsn: "8509", rate: 18, description: "Kitchen appliances" },
    "Camera": { hsn: "9006", rate: 18, description: "Digital + DSLR cameras" },
    "Speakers + audio": { hsn: "8518", rate: 18, description: "Audio equipment" },
    "Headphones + earbuds": { hsn: "8518", rate: 18, description: "Headphones + earphones" },
    "Chargers + adapters": { hsn: "8504", rate: 18, description: "Battery chargers + adapters" },
    "Power banks": { hsn: "8507", rate: 18, description: "Portable power banks" },
    "LED bulbs + lights": { hsn: "9405", rate: 12, description: "LED lights + bulbs" },
    "Mobile screen + LCD": { hsn: "8528", rate: 18, description: "Display panels" },
    "Repair services (labour)": { hsn: "9987", rate: 18, description: "Repair + maintenance services" },
    "Warranty extension": { hsn: "9997", rate: 18, description: "Insurance/warranty services" },
    "CCTV cameras": { hsn: "8525", rate: 18, description: "Surveillance cameras" },
    "Printers + scanners": { hsn: "8443", rate: 18, description: "Computer peripherals" },
    "Software (packaged)": { hsn: "8523", rate: 18, description: "Packaged software (off-the-shelf)" },
  },
  exemptItems: [], // No exempt items in electronics
  compositionSchemeRate: 1,  // Composition: 1% for traders
  reverseChargeApplies: false,
  eInvoiceThreshold: 5_00_00_000,
  defaultInvoicePrefix: "ELEC",
  requiresHSNOnInvoice: true,
  requiresPlaceOfSupply: true,
  hasServiceCharge: false,
  hasCess: false,
  hasAbatement: false,
  complianceNotes: "18% GST on most electronics (smartphones/laptops/Appliances). 28% on ACs. 12% on LED lights. Repair services at 18% (SAC 9987). IMEI/serial number mandatory on invoice.",
}

const AUTO_SERVICE_CONFIG: GstConfig = {
  businessType: "auto_service",
  defaultGstRate: 18,
  defaultSacCode: "9987",    // SAC for repair + maintenance services
  commonHsnCodes: {
    // Service labour
    "Service labour (mechanical)": { hsn: "9987", rate: 18, description: "Mechanical repair labour" },
    "Service labour (electrical)": { hsn: "9987", rate: 18, description: "Electrical repair labour" },
    "Service labour (body + paint)": { hsn: "9987", rate: 18, description: "Body + paint work" },
    "Denting + painting (per panel)": { hsn: "9987", rate: 18, description: "Body repair" },
    "Car wash": { hsn: "9987", rate: 18, description: "Car wash + cleaning" },
    "Dry cleaning (interior)": { hsn: "9987", rate: 18, description: "Interior cleaning" },
    // Spare parts (auto parts)
    "Engine oil": { hsn: "2710", rate: 18, description: "Petroleum-based lubricants" },
    "Brake pads": { hsn: "8708", rate: 28, description: "Auto brake parts" },
    "Clutch plates": { hsn: "8708", rate: 28, description: "Auto clutch parts" },
    "Spark plugs": { hsn: "8511", rate: 18, description: "Engine ignition parts" },
    "Battery": { hsn: "8507", rate: 18, description: "Lead-acid vehicle batteries" },
    "Tyres": { hsn: "4011", rate: 28, description: "New rubber tyres" },
    "Tube": { hsn: "4013", rate: 28, description: "Tyre tubes" },
    "Wipers": { hsn: "8512", rate: 18, description: "Wiper blades + arms" },
    "Headlight + taillight": { hsn: "8512", rate: 18, description: "Vehicle lighting" },
    "Filter (air)": { hsn: "8421", rate: 18, description: "Air filters" },
    "Filter (oil)": { hsn: "8421", rate: 18, description: "Oil filters" },
    "Filter (fuel)": { hsn: "8421", rate: 18, description: "Fuel filters" },
    "Coolant": { hsn: "3820", rate: 18, description: "Radiator coolant" },
    "Brake fluid": { hsn: "2710", rate: 18, description: "Brake hydraulic fluid" },
    "Brake shoe": { hsn: "8708", rate: 28, description: "Auto brake parts" },
    "Suspension parts": { hsn: "8708", rate: 28, description: "Suspension + steering parts" },
    "Engine parts": { hsn: "8409", rate: 28, description: "Engine + parts" },
    "Generic auto parts": { hsn: "8708", rate: 28, description: "Other auto parts" },
    "Towing services": { hsn: "9987", rate: 18, description: "Vehicle towing" },
    "Vehicle inspection (PUC)": { hsn: "9991", rate: 18, description: "Pollution check" },
  },
  exemptItems: [], // No exemptions for auto parts/services
  compositionSchemeRate: 1,  // Composition: 1% for service providers
  reverseChargeApplies: false,
  eInvoiceThreshold: 5_00_00_000,
  defaultInvoicePrefix: "AUTO",
  requiresHSNOnInvoice: true,
  requiresPlaceOfSupply: true,
  hasServiceCharge: false,
  hasCess: false,
  hasAbatement: false,
  complianceNotes: "18% GST on service labour (SAC 9987). 28% on most auto parts (tyres/brakes/clutch). 18% on engine oil/batteries/spark plugs. Vehicle registration number mandatory on invoice.",
}

const TRAVEL_CONFIG: GstConfig = {
  businessType: "travel",
  defaultGstRate: 5,            // Tour operator services get 5% with abatement
  defaultSacCode: "9985",      // SAC for tour operator services
  commonHsnCodes: {
    "Tour package (incl. accommodation + transport)": { hsn: "9985", rate: 5, description: "Tour operator services with 70% abatement" },
    "Air ticket (domestic)": { hsn: "9964", rate: 5, description: "Air transport of passengers (domestic, economy)" },
    "Air ticket (international, economy)": { hsn: "9964", rate: 5, description: "International economy air tickets" },
    "Air ticket (business class)": { hsn: "9964", rate: 12, description: "Business/first class air tickets" },
    "Railway ticket": { hsn: "9964", rate: 0, description: "Rail travel — exempt (govt service)" },
    "Bus ticket (state transport)": { hsn: "9964", rate: 0, description: "State transport — exempt" },
    "Bus ticket (private AC)": { hsn: "9964", rate: 5, description: "Private AC bus tickets" },
    "Hotel booking (room tariff < ₹1,000)": { hsn: "9963", rate: 0, description: "Hotels with tariff ≤ ₹1,000 — exempt" },
    "Hotel booking (₹1,000-2,500)": { hsn: "9963", rate: 12, description: "Hotels with tariff ₹1,000-2,500" },
    "Hotel booking (₹2,500-7,500)": { hsn: "9963", rate: 18, description: "Hotels with tariff ₹2,500-7,500" },
    "Hotel booking (> ₹7,500)": { hsn: "9963", rate: 28, description: "Hotels with tariff > ₹7,500" },
    "Visa processing (consultancy)": { hsn: "9999", rate: 18, description: "Visa consultancy services" },
    "Travel insurance": { hsn: "9997", rate: 18, description: "Insurance services" },
    "Passport services (consultancy)": { hsn: "9999", rate: 18, description: "Passport application consultancy" },
  },
  exemptItems: [
    "railway tickets (govt)",
    "state transport bus tickets",
    "hotel rooms with tariff ≤ ₹1,000",
  ],
  compositionSchemeRate: 1,  // Composition: 1% for service providers
  reverseChargeApplies: false,
  eInvoiceThreshold: 5_00_00_000,
  defaultInvoicePrefix: "TRAV",
  requiresHSNOnInvoice: false,
  requiresPlaceOfSupply: true,
  hasServiceCharge: false,
  hasCess: false,
  hasAbatement: true,
  abatementPct: 70, // Tour operators: 70% abatement → GST on 30% of value
  complianceNotes: "5% GST on tour packages (with 70% abatement = effective 1.5% of value). Air tickets: 5% economy / 12% business. Hotels: 0/12/18/28% based on tariff slab. Railways + state transport exempt.",
}

const REAL_ESTATE_CONFIG: GstConfig = {
  businessType: "real_estate",
  defaultGstRate: 5,           // Affordable housing under CLSS
  defaultSacCode: "9972",     // SAC for real estate services
  commonHsnCodes: {
    "Residential (affordable < ₹45L + ≤60 sqm carpet)": { hsn: "9972", rate: 1, description: "Affordable housing (CLSS) — 1%" },
    "Residential (non-affordable)": { hsn: "9972", rate: 5, description: "Other residential — 5% (no ITC)" },
    "Commercial (shops/offices)": { hsn: "9972", rate: 12, description: "Commercial real estate — 12%" },
    "Residential plot sale": { hsn: "9972", rate: 18, description: "Plot sale (after occupancy certificate)" },
    "Construction service (residential)": { hsn: "9954", rate: 18, description: "Works contract — residential (after occupancy)" },
    "Construction service (commercial)": { hsn: "9955", rate: 18, description: "Works contract — commercial" },
    "Property management + brokerage": { hsn: "9972", rate: 18, description: "Real estate agency + brokerage" },
    "Rental income (residential)": { hsn: "9972", rate: 0, description: "Residential rent — exempt" },
    "Rental income (commercial ≥ ₹20L)": { hsn: "9972", rate: 18, description: "Commercial rent (above threshold)" },
    "Parking slot sale": { hsn: "9972", rate: 18, description: "Parking space — treated as common area" },
  },
  exemptItems: [
    "residential rental income",
    "agricultural land sale",
    "sale of land after occupancy certificate",
  ],
  compositionSchemeRate: 1,  // Composition: 1% for affordable housing
  reverseChargeApplies: true,  // RCM applies to real estate agent services (govt to GTA)
  eInvoiceThreshold: 5_00_00_000,
  defaultInvoicePrefix: "RE",
  requiresHSNOnInvoice: true,
  requiresPlaceOfSupply: true,
  hasServiceCharge: false,
  hasCess: false,
  hasAbatement: false,
  complianceNotes: "1% GST on affordable housing (CLSS, ≤₹45L + ≤60 sqm). 5% on other residential (no ITC). 12% on commercial. 18% on brokerage + plot sale. Residential rent exempt. RCM applies to GTA services.",
}

const AGENCY_CONFIG: GstConfig = {
  businessType: "agency",
  defaultGstRate: 18,
  defaultSacCode: "9983",    // SAC for IT/ITES services (agency default)
  commonHsnCodes: {
    "Digital marketing services": { hsn: "9983", rate: 18, description: "SEO/SEM/SMM services" },
    "Web development services": { hsn: "9983", rate: 18, description: "Web/app development" },
    "Graphic design services": { hsn: "9983", rate: 18, description: "Brand + design" },
    "Content writing services": { hsn: "9983", rate: 18, description: "Content creation" },
    "Consultancy (business strategy)": { hsn: "9983", rate: 18, description: "Business consulting" },
    "Consultancy (HR + recruitment)": { hsn: "9985", rate: 18, description: "HR consultancy" },
    "Consultancy (legal + accounting)": { hsn: "9982", rate: 18, description: "Professional services" },
    "Cloud hosting (resold)": { hsn: "9983", rate: 18, description: "Cloud services" },
    "Subscription services (resold)": { hsn: "9983", rate: 18, description: "SaaS resale" },
    "Advertising space (own media)": { hsn: "9983", rate: 18, description: "Ad space sale" },
    "Advertising space (resold)": { hsn: "9983", rate: 18, description: "Ad space resale" },
  },
  exemptItems: [], // No exempt items for agency
  compositionSchemeRate: 1,  // Composition: 1% for service providers
  reverseChargeApplies: false,
  eInvoiceThreshold: 5_00_00_000,
  defaultInvoicePrefix: "AGENCY",
  requiresHSNOnInvoice: false,  // SAC for services — HSN not required
  requiresPlaceOfSupply: true,
  hasServiceCharge: false,
  hasCess: false,
  hasAbatement: false,
  complianceNotes: "18% GST on all agency services (digital marketing, web dev, consultancy). Composition scheme at 1% available for service providers < ₹50L turnover. SAC code on invoice.",
}

// ─── Lookup table ────────────────────────────────────────────────────────────

const GST_CONFIGS: Record<BusinessType, GstConfig> = {
  restaurant: RESTAURANT_CONFIG,
  medical_store: MEDICAL_STORE_CONFIG,
  retail: RETAIL_KIRANA_CONFIG,
  salon: SALON_CONFIG,
  coaching: COACHING_CONFIG,
  electronics: ELECTRONICS_CONFIG,
  auto_service: AUTO_SERVICE_CONFIG,
  travel: TRAVEL_CONFIG,
  real_estate: REAL_ESTATE_CONFIG,
  agency: AGENCY_CONFIG,
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Get the GST configuration for a given business type.
 */
export function getGstConfig(businessType: string): GstConfig {
  const bt = (businessType || "retail") as BusinessType
  return GST_CONFIGS[bt] || GST_CONFIGS.retail
}

/**
 * Get the list of all business types supported by the universal invoice system.
 */
export function listBusinessTypes(): BusinessType[] {
  return Object.keys(GST_CONFIGS) as BusinessType[]
}

/**
 * Look up the HSN code + GST rate for a specific product/service name within
 * a business type. Returns null if no match found (caller should fall back
 * to defaultGstRate).
 */
export function lookupHsn(businessType: string, name: string): { hsn: string; rate: number; description: string } | null {
  const config = getGstConfig(businessType)
  const normalized = name.toLowerCase().trim()
  // Try exact match first
  for (const [key, value] of Object.entries(config.commonHsnCodes)) {
    if (key.toLowerCase() === normalized) return value
  }
  // Try contains match
  for (const [key, value] of Object.entries(config.commonHsnCodes)) {
    if (normalized.includes(key.toLowerCase()) || key.toLowerCase().includes(normalized)) {
      return value
    }
  }
  return null
}

/**
 * Check if an item is GST-exempt for a business type.
 */
export function isExemptItem(businessType: string, name: string): boolean {
  const config = getGstConfig(businessType)
  const normalized = name.toLowerCase().trim()
  return config.exemptItems.some(item => normalized.includes(item.toLowerCase()))
}

/**
 * Validate a GSTIN (15-character format).
 * Returns the state code (first 2 digits) if valid, null otherwise.
 */
export function validateGstin(gstin: string): string | null {
  if (!gstin) return null
  const clean = gstin.trim().toUpperCase()
  if (clean.length !== 15) return null
  // Pattern: 2 digits + 5 letters + 4 digits + 1 letter + 1 alphanumeric + Z + 1 alphanumeric
  const pattern = /^\d{2}[A-Z]{5}\d{4}[A-Z]{1}[A-Z\d]{1}Z[A-Z\d]{1}$/
  if (!pattern.test(clean)) return null
  return clean.slice(0, 2) // state code
}

/**
 * Convert Indian state name to GST state code (first 2 digits of GSTIN).
 * Returns null if state not found.
 */
export function stateNameToCode(stateName: string): string | null {
  const STATE_CODES: Record<string, string> = {
    "jammu and kashmir": "01",
    "himachal pradesh": "02",
    "punjab": "03",
    "chandigarh": "04",
    "uttarakhand": "05",
    "haryana": "06",
    "delhi": "07",
    "rajasthan": "08",
    "uttar pradesh": "09",
    "bihar": "10",
    "sikkim": "11",
    "arunachal pradesh": "12",
    "nagaland": "13",
    "manipur": "14",
    "mizoram": "15",
    "tripura": "16",
    "meghalaya": "17",
    "assam": "18",
    "west bengal": "19",
    "jharkhand": "20",
    "odisha": "21",
    "chhattisgarh": "22",
    "madhya pradesh": "23",
    "gujarat": "24",
    "daman and diu": "25",
    "dadra and nagar haveli and daman and diu": "26",
    "maharashtra": "27",
    "andhra pradesh (old)": "28",
    "karnataka": "29",
    "goa": "30",
    "lakshadweep": "31",
    "kerala": "32",
    "tamil nadu": "33",
    "puducherry": "34",
    "andaman and nicobar islands": "35",
    "telangana": "36",
    "andhra pradesh": "37",
    "ladakh": "38",
  }
  return STATE_CODES[stateName.toLowerCase().trim()] || null
}

/**
 * Determine if a transaction is intra-state or inter-state.
 * Returns true if intra-state (CGST+SGST split applies), false if inter-state (IGST).
 */
export function isIntraState(supplierGstin: string | null, supplierState: string | null, customerGstin: string | null, customerState: string | null): boolean {
  // If both GSTINs present, compare state codes (first 2 digits)
  if (supplierGstin && customerGstin) {
    const supplierCode = validateGstin(supplierGstin)
    const customerCode = validateGstin(customerGstin)
    if (supplierCode && customerCode) {
      return supplierCode === customerCode
    }
  }
  // Fallback to state name comparison
  if (supplierState && customerState) {
    return supplierState.toLowerCase().trim() === customerState.toLowerCase().trim()
  }
  // If only one party has state info, assume intra-state (B2C default)
  return true
}

export { GST_CONFIGS }
