"use client"

import { POS_TYPES } from "@/lib/plans"

// ─── Use case content (real, from PRD §8.3) ──────────────────────────────────
export interface UseCaseData {
  tag: string
  title: string
  subtitle: string
  description: string
  plan: string
  exampleBotName: string
  exampleConversation: { role: "customer" | "bot"; text: string }[]
  benefits: { title: string; desc: string }[]
}

const useCases: Record<string, UseCaseData> = {
  "use-case-restaurant": {
    tag: "Restaurants & Cloud Kitchens",
    title: "Restaurants",
    subtitle: "Stop answering the same WhatsApp message 50 times a day. Menu, specials, and availability answered automatically.",
    description: "Your diners get instant answers on WhatsApp and your website — today's special, veg/non-veg, price, table booking, hours. Your staff focuses on food, not phones.",
    plan: "growth",
    exampleBotName: "Biryani House Bot",
    exampleConversation: [
      { role: "customer", text: "Aaj kya special hai?" },
      { role: "bot", text: "Namaste! Today's special is Hyderabadi Mutton Biryani at ₹280, and Veg Dum Biryani at ₹220. Both served with raita and salan." },
      { role: "customer", text: "Mutton biryani available?" },
      { role: "bot", text: "Yes, Mutton Biryani is in stock right now. We're open until 11 PM. Would you like to place a takeaway order?" },
    ],
    benefits: [
      { title: "Auto-answer menu queries", desc: "Today's special, veg/non-veg, prices, availability — answered in seconds, 24/7." },
      { title: "Petpooja sync", desc: "Connect Petpooja and sold-out items update automatically. No more telling customers 'sorry, sold out'." },
      { title: "Book tables & takeaways", desc: "AI handles reservation requests and takeaway orders during business hours." },
    ],
  },
  "use-case-medical": {
    tag: "Pharmacies & Medical Stores",
    title: "Medical Stores",
    subtitle: "Your patients shouldn't have to call to know if a medicine is in stock. Connect Tally and let the AI answer.",
    description: "Every medicine, every stock level, every prescription query — visible to customers on WhatsApp before they leave home. No missed customers, no 'sorry not available' surprises.",
    plan: "growth",
    exampleBotName: "Sharma AI",
    exampleConversation: [
      { role: "customer", text: "Do you have Crocin 500mg?" },
      { role: "bot", text: "Yes, Crocin 500mg (10 tablets) is available at ₹32. We're open until 10 PM today. Shall I keep one aside for you?" },
      { role: "customer", text: "What about Azithromycin 500?" },
      { role: "bot", text: "Sorry, Azithromycin 500mg is currently out of stock. It will be available by tomorrow morning. Please consult your doctor for an alternative." },
    ],
    benefits: [
      { title: "Tally live sync", desc: "Stock levels update every 15 minutes from Tally. Customers get accurate answers instantly." },
      { title: "Prescription guidance", desc: "Upload your medicine catalog as PDF. AI answers dosage, side-effects, and availability questions." },
      { title: "Reduce missed calls", desc: "Patients get answers even at 2 AM. No more lost customers because nobody picked up." },
    ],
  },
  "use-case-retail": {
    tag: "Retail & Kirana",
    title: "Retail / Kirana",
    subtitle: "Daily stock changes — rice, oil, pulses fluctuate. WhatsApp catalogue updated automatically every morning.",
    description: "Live inventory sync to WhatsApp catalogue. Customers message to check prices and availability before walking in. Perfect for kirana stores, grocery shops, and mobile recharge stores.",
    plan: "growth",
    exampleBotName: "Sharma Kirana AI",
    exampleConversation: [
      { role: "customer", text: "Aaj basmati rice ka rate kya hai?" },
      { role: "bot", text: "Basmati Rice 5kg (India Gate) is ₹525, available in stock. We also have 1kg packs at ₹115. Free home delivery for orders above ₹500." },
      { role: "customer", text: "Cooking oil available?" },
      { role: "bot", text: "Yes, Fortune Sunflower Oil 1L is ₹145, and Saffola Gold 1L is ₹185. Both in stock. Would you like to order?" },
    ],
    benefits: [
      { title: "WhatsApp catalogue", desc: "Your entire catalogue visible on WhatsApp, updated automatically when stock changes." },
      { title: "Hindi + Hinglish", desc: "Customers type how they speak — 'aaj rate kya hai' — AI understands perfectly." },
      { title: "Reduce phone calls", desc: "40 calls a day become 4. Staff focuses on in-store customers, not phone calls." },
    ],
  },
    subtitle: "Admission queries at all hours, fee structure questions. Your AI handles admissions and FAQs autonomously.",
    description: "White-label AI handles admissions queries, batch timings, fees, syllabus, faculty info — 24/7. Prospective students get instant answers instead of waiting for office hours.",
    plan: "growth",
    exampleBotName: "Smart Batch AI",
  "use-case-salon": {
    tag: "Salons & Beauty Parlors",
    title: "Salons & Beauty",
    subtitle: "Appointment queries, price list, stylist availability. Your AI books appointments and answers price queries.",
    description: "Customers ask about services, prices, stylist availability, and appointments — all answered instantly. Free up your front desk from repetitive phone calls.",
    plan: "starter",
    exampleBotName: "Glow AI",
    exampleConversation: [
      { role: "customer", text: "Haircut and facial ka price?" },
      { role: "bot", text: "Haircut & Style: ₹400 (with Riya, senior stylist), ₹250 (with junior). O3+ Brightening Facial: ₹800. Combo offer: Haircut + Facial = ₹999 (save ₹210)." },
      { role: "customer", text: "Riya available tomorrow?" },
      { role: "bot", text: "Riya is available tomorrow (Wednesday) at 11 AM, 2 PM, and 5 PM. Shall I book the 2 PM slot for haircut + facial?" },
    ],
    benefits: [
      { title: "Appointment booking", desc: "AI shows available slots and books appointments directly into your calendar." },
      { title: "Service menu + prices", desc: "Upload your price list. Customers get accurate quotes instantly." },
      { title: "Reduce no-shows", desc: "Automated reminders reduce no-shows. AI confirms bookings on WhatsApp." },
    ],
  },
  "use-case-real-estate": {
    tag: "Real Estate Agents",
    title: "Real Estate",
    subtitle: "Property queries day and night, lead qualification. Your AI pre-qualifies leads 24/7.",
    description: "White-label AI pre-qualifies leads before agent call. Answers property specs, pricing, location, site-visit booking — 24/7. Agents only talk to serious buyers.",
    plan: "professional",
    exampleBotName: "PropConnect AI",
    exampleConversation: [
      { role: "customer", text: "2BHK in Andheri under 1.5cr?" },
      { role: "bot", text: "We have 3 options in Andheri West under ₹1.5 Cr: (1) 2BHK 720 sqft at Lokhandwala — ₹1.35 Cr, (2) 2BHK 680 sqft at Versova — ₹1.42 Cr, (3) 2BHK 750 sqft at Four Bungalows — ₹1.48 Cr. Want a site visit this weekend?" },
      { role: "customer", text: "Tell me about the Lokhandwala one" },
      { role: "bot", text: "Lokhandwala 2BHK: 720 sqft, semi-furnished, 2 balconies, covered parking, 5th floor with lift. Gated society with gym & garden. Ready to move. Loan eligible up to 90%." },
    ],
    benefits: [
      { title: "Lead qualification", desc: "AI asks budget, location, timeline, BHK preference — passes only serious leads to agents." },
      { title: "24/7 capture", desc: "NRI buyers, night-shift professionals — capture every enquiry, even at 3 AM." },
      { title: "Property details", desc: "Upload property PDFs. AI answers exact specs, pricing, amenities instantly." },
    ],
  },
  "use-case-electronics": {
    tag: "Electronics & Appliance Dealers",
    title: "Electronics Dealers",
    subtitle: "Warranty queries, service calls, product support. After-Sales RAG is the killer feature.",
    description: "Upload warranty cards as PDFs. Customers ask about warranty on WhatsApp. AI reads actual document and answers with exact coverage. Customer asked about warranty at 11:30 PM — AI answered in 3 seconds.",
    plan: "growth",
    exampleBotName: "CoverSmart AI",
    exampleConversation: [
      { role: "customer", text: "My Samsung TV warranty is valid?" },
      { role: "bot", text: "Yes — your Samsung 55\" QLED (invoice #SM-2391, purchased 12-Jan-2024) has 2-year comprehensive warranty valid until 12-Jan-2026. 1-year extended warranty on panel valid until 12-Jan-2027." },
      { role: "customer", text: "Screen has lines, what to do?" },
      { role: "bot", text: "This is covered under warranty. Please call Samsung Care at 1800-40-7267864 with your invoice #SM-2391, or visit the nearest service centre: Andheri West (3km from your address). I've noted your complaint — our team will call within 2 hours." },
    ],
    benefits: [
      { title: "After-sales RAG", desc: "Upload warranty cards, manuals, service procedures. AI answers from actual documents." },
      { title: "Service call automation", desc: "Customers report issues on WhatsApp. AI logs complaint, books service visit." },
      { title: "Invoice & warranty lookup", desc: "AI retrieves customer's exact invoice & warranty status instantly." },
    ],
  },
  "use-case-auto-service": {
    tag: "Auto Service Centres",
    title: "Auto Service Centres",
    subtitle: "Service history queries, parts availability, warranty. RAG on job cards + inventory sync.",
    description: "Customer asked when their car was last serviced. AI answered in 4 seconds with exact date, work done, and next service due date. Magic.",
    plan: "professional",
    exampleBotName: "AutoAssist AI",
    exampleConversation: [
      { role: "customer", text: "When was my Swift last serviced?" },
      { role: "bot", text: "Your Maruti Swift (DL8C-A-7821) was last serviced on 14-Feb-2025: 40,000 km periodic service. Work done: oil change, brake pad replacement, wheel alignment, AC filter cleaning. Total bill: ₹4,850. Next service due at 50,000 km (approx. 14-Aug-2025)." },
      { role: "customer", text: "Brake pads available?" },
      { role: "bot", text: "Yes, Maruti Swift brake pads (front) are in stock — ₹1,450 per pair (genuine Maruti). Fitting charge ₹300. Shall I book a slot for tomorrow?" },
    ],
    benefits: [
      { title: "Service history RAG", desc: "Upload job cards. AI retrieves exact last service date, work done, next due." },
      { title: "Parts inventory sync", desc: "Live parts availability from your inventory. Customers know what's in stock before they come." },
      { title: "Service booking", desc: "AI books service slots, sends reminders, follows up on feedback." },
    ],
  },
  "use-case-travel": {
    tag: "Travel Agencies",
    title: "Travel Agencies",
    subtitle: "Itinerary queries, package bookings, visa FAQs answered 24/7 — even when your team is asleep.",
    description: "From honeymoon package queries to visa document checklists, your AI handles every enquiry. NRI clients get answers in their timezone; your team gets pre-qualified leads only.",
    plan: "growth",
    exampleBotName: "WanderLust AI",
    exampleConversation: [
      { role: "customer", text: "Maldives honeymoon package for December?" },
      { role: "bot", text: "Our 4N/5D Maldives Honeymoon package starts at ₹68,999 per couple (Nov–Feb peak). Includes beach villa, all meals, speedboat transfers, sunset dolphin cruise. Direct flights from Mumbai available. Want a custom quote?" },
      { role: "customer", text: "Visa documents needed?" },
      { role: "bot", text: "Indians get free 30-day visa on arrival in Maldives. Carry: passport (6+ months validity), return ticket, hotel booking, USD 50+ per day proof of funds. No prior visa application needed!" },
    ],
    benefits: [
      { title: "Itinerary automation", desc: "Upload package PDFs. AI answers exact inclusions, exclusions, prices instantly." },
      { title: "Visa & docs RAG", desc: "AI answers visa requirements, document checklists, currency rules from your uploaded knowledge base." },
      { title: "NRI & after-hours", desc: "Capture every enquiry — clients in US/UK timezones get answers without waiting for office hours." },
    ],
  },
  "use-case-agency": {
    tag: "Digital Agencies & Freelancers",
    title: "Digital Agencies",
    subtitle: "White-label MindStack AI. Resell to your clients. Keep the margin. Multi-client dashboard.",
    description: "Resell MindStack AI under your own agency brand. Onboard clients in minutes, manage them from a single dashboard, set your own pricing. ROI after 5 clients.",
    plan: "business",
    exampleBotName: "Agency Pro AI",
    exampleConversation: [
      { role: "customer", text: "Can I resell MindStack to my clients?" },
      { role: "bot", text: "Yes! Our Business plan (₹4,999/mo) includes white-label dashboard, unlimited chatbots, and API access. Resell at your price — typical agencies charge ₹1,499/mo per client. ROI after just 5 clients." },
      { role: "customer", text: "Can I manage all clients from one place?" },
      { role: "bot", text: "Yes — the Agency Dashboard lets you onboard clients, configure chatbots, monitor queries, and bill clients — all from one login. Multi-tenant isolation, your branding throughout." },
    ],
    benefits: [
      { title: "White-label resell", desc: "Your brand on the dashboard, your logo on client invoices. MindStack invisible." },
      { title: "Multi-client dashboard", desc: "Onboard, configure, monitor, and bill clients — one login, one place." },
      { title: "Healthy margins", desc: "Pay ₹999/mo, resell at ₹1,499+/mo. ROI after 5 clients; pure profit after that." },
    ],
  },
  "use-case-msme": {
    tag: "MSME / Small Factory / Manufacturing",
    title: "MSME / Small Factory",
    subtitle: "B2B enquiries, bulk order quotes, job work scheduling — all automated. Your AI handles Udyam-registered manufacturing businesses 24/7.",
    description: "From textile mills in Surat to auto-parts manufacturers in Pune — every Indian MSME can have its own AI assistant. Answers product catalog, pricing, GST/HSN, job work enquiries, delivery timelines. Captures B2B leads with quantity, specs, and delivery date — routes to owner for custom quote.",
    plan: "professional",
    exampleBotName: "Factory AI",
    exampleConversation: [
      { role: "customer", text: "We need 500 units of MS-2001 spec. Bulk price?" },
      { role: "bot", text: "Thanks for the enquiry! MS-2001 (Mild Steel flange, 50mm bore) is in our catalog at ₹85/unit for retail. For 500 units B2B, our bulk pricing starts at ₹72/unit (GST 18%, HSN 7307) — total ₹36,000 + ₹6,480 GST = ₹42,480. Delivery: 7-10 working days ex-factory Pune. Shall I route this to our owner for a custom quote with freight?" },
      { role: "customer", text: "Udyam number? Job work karwana hai." },
      { role: "bot", text: "Our Udyam Registration: UDYAM-MH-03-0012345. Yes, we do job work (SAC 9988, GST 18%) — what processing do you need (CNC, drilling, grinding)? Share drawings/specs and we'll quote within 24 hours. 🏭" },
    ],
    benefits: [
      { title: "B2B lead capture", desc: "AI collects quantity, specs, delivery date — routes only serious B2B enquiries to owner for custom quote." },
      { title: "Product catalog RAG", desc: "Upload your product catalog. AI answers exact specs, pricing, HSN codes, GST rates from documents." },
      { title: "Job work scheduling", desc: "Customers ask about CNC/drilling/grinding job work — AI clarifies scope and books slots with the production team." },
    ],
  },
  "use-case-other": {
    tag: "Other Businesses",
    title: "Other Businesses",
    subtitle: "Any business we haven't listed — fitness centres, tuition classes, catering, photography, event planners, real-estate brokers, gyms, dental clinics, pet stores, salons, boutiques, and more.",
    description: "MindStack AI works for ANY business that needs a 24/7 WhatsApp + website assistant. Pick 'Other' at signup, tell us your industry, and the AI adapts. Upload your documents (price list, FAQ, services menu, policies) — the chatbot answers from YOUR context, in your customers' language.",
    plan: "growth",
    exampleBotName: "Your Business AI",
    exampleConversation: [
      { role: "customer", text: "Hi, what services do you offer?" },
      { role: "bot", text: "Namaste! Welcome to our business. Based on our service catalog, we offer a range of options — please tell me what you're looking for and I'll share exact pricing, availability, and booking details. 🙏" },
      { role: "customer", text: "What are your hours?" },
      { role: "bot", text: "We're open Monday to Saturday, 9 AM to 8 PM. Sunday by appointment. Want me to book a slot for you? 😊" },
    ],
    benefits: [
      { title: "Works for any industry", desc: "Pick 'Other' at signup, tell us your sector — the AI adapts to your business type." },
      { title: "Upload-your-own knowledge", desc: "Upload your price list, FAQ, services menu, policies — the chatbot answers from YOUR documents only." },
      { title: "All the standard features", desc: "RAG-powered accuracy, Hindi + English + Hinglish, WhatsApp + website widget, lead capture, multi-language — all included." },
    ],
  },
}

export function useCaseData(section: string): UseCaseData | null {
  return useCases[section] || null
}

export const useCaseGrid = [
  { id: "use-case-restaurant", icon: "UtensilsCrossed", title: "Restaurants", desc: "Menu, specials, availability — auto-answered on WhatsApp.", botName: "Biryani House Bot" },
  { id: "use-case-medical", icon: "Pill", title: "Medical Stores", desc: "Live Tally stock on WhatsApp. No more missed calls.", botName: "Sharma AI" },
  { id: "use-case-retail", icon: "ShoppingBag", title: "Retail / Kirana", desc: "Daily stock changes synced to WhatsApp catalogue.", botName: "Sharma Kirana AI" },
  { id: "use-case-salon", icon: "Scissors", title: "Salons & Beauty", desc: "Appointment booking, price list, stylist availability.", botName: "Glow AI" },
  { id: "use-case-msme", icon: "Factory", title: "MSME / Small Factory", desc: "B2B enquiries, bulk order quotes, job work scheduling — all automated.", botName: "Factory AI" },
  { id: "use-case-real-estate", icon: "Building2", title: "Real Estate", desc: "Property queries day and night, leads qualified 24/7.", botName: "PropConnect AI" },
  { id: "use-case-electronics", icon: "Smartphone", title: "Electronics Dealers", desc: "Warranty queries answered from actual warranty cards.", botName: "CoverSmart AI" },
  { id: "use-case-auto-service", icon: "Car", title: "Auto Service Centres", desc: "Service history, parts availability, warranty — all RAG-powered.", botName: "AutoAssist AI" },
  { id: "use-case-travel", icon: "Plane", title: "Travel Agencies", desc: "Itinerary queries, package bookings, visa FAQs — 24/7.", botName: "WanderLust AI" },
  { id: "use-case-agency", icon: "Briefcase", title: "Digital Agencies", desc: "White-label resell to clients. Multi-client dashboard.", botName: "Agency Pro AI" },
  { id: "use-case-other", icon: "Sparkles", title: "Other Businesses", desc: "Any business we haven't listed — tell us your industry, the AI adapts.", botName: "Your Business AI" },
]

// ─── Product detail content ──────────────────────────────────────────────────
export interface ProductData {
  tag: string
  title: string
  subtitle: string
  paragraphs: string[]
  features: { title: string; desc: string }[]
  plan: string
}

export function productData(section: string): ProductData | null {
  if (section === "product-ai") {
    return {
      tag: "MindStack AI",
      title: "White-Label AI Chatbot",
      subtitle: "Your business gets its own branded AI assistant — grounded in your documents, speaking your customers' language, available 24/7 on WhatsApp and your website.",
      paragraphs: [
        "Unlike generic chatbots that say 'powered by ChatGPT', MindStack AI gives every business an AI that carries the business's own name (like 'Sharma AI' or 'Biryani House Bot'), knows its own products, answers in Hindi/English/Hinglish, and updates itself when stock changes.",
        "The AI uses strict RAG (Retrieval-Augmented Generation) — it answers ONLY from your uploaded documents. No hallucinations, no generic internet knowledge. When it doesn't know, it uses your configured fallback message. When the customer asks for a human, it escalates.",
        "Setup takes 15 minutes: upload your documents (PDF menu, warranty card, fee structure), name your AI, copy the widget code. No developer needed.",
      ],
      features: [
        { title: "RAG-powered accuracy", desc: "Answers grounded exclusively in your uploaded documents. Confidence threshold 0.72. Below it → fallback message." },
        { title: "Multi-document ingestion", desc: "PDF, Word, Excel, CSV, images. Chunked at 500 tokens, embedded, indexed in your private vector namespace." },
        { title: "Hindi + English + Hinglish", desc: "AI detects customer's language and replies in the same language. Native Indian context." },
        { title: "White-label branding", desc: "Chatbot name, avatar, brand color, welcome message, tone — all configurable. Customer never sees 'MindStack'." },
        { title: "WhatsApp + Website widget", desc: "Deploy on WhatsApp Business API and as an embeddable widget on your site. One-line install." },
        { title: "Human handoff", desc: "Customer types 'human' or 'agent' → AI sends escalation message, flags conversation in your dashboard." },
      ],
      plan: "growth",
    }
  }
  if (section === "product-live") {
    return {
      tag: "MindStack Live",
      title: "Real-Time Inventory Sync",
      subtitle: "Live stock and pricing from your POS software — synced automatically to WhatsApp catalogue and your website widget. So your AI never says 'in stock' when it isn't.",
      paragraphs: [
        "MindStack Live reads live stock and pricing from your existing POS software (Tally, Vyapar, Petpooja, Marg, Zoho, UrbanPiper, or any CSV) and pushes it to WhatsApp Business Catalogue + your website widget.",
        "When stock changes in Tally, your AI's answers update automatically — so a customer asking 'Do you have Crocin 500mg?' gets a live, accurate answer instead of a hallucinated one.",
        "Tally is used by an estimated 2 million Indian businesses. Cracking a reliable, maintenance-free Tally connector alone unlocks a multi-crore revenue channel.",
      ],
      features: [
        { title: "Tally ERP / TallyPrime", desc: "Tally ODBC + XML API. Desktop agent reads your data every 15 minutes. CSV fallback for 100% coverage." },
        { title: "Vyapar, Petpooja, Marg, Zoho", desc: "REST API + OAuth + webhooks. Cloud-to-cloud, no desktop agent needed." },
        { title: "Universal CSV fallback", desc: "Works for 100% of businesses. Upload a CSV, items sync instantly." },
        { title: "WhatsApp Catalogue sync", desc: "After each sync, push to Meta WhatsApp Business Catalogue API. Out-of-stock items marked unavailable automatically." },
        { title: "Low-stock alerts", desc: "Set thresholds per category. Below threshold → WhatsApp message to owner. Daily summary at 9 AM." },
        { title: "Re-embedding on sync", desc: "Each item's name + description + price + availability is re-indexed. AI answers reflect live stock." },
      ],
      plan: "professional",
    }
  }
  return null
}

// ─── FAQ content (real, from PRD §8.4) ───────────────────────────────────────
export const FAQ_ITEMS = [
  {
    q: "Is my data safe?",
    a: "Yes. All data encrypted in transit (TLS 1.3) and at rest (AES-256). Each business gets an isolated database partition and vector namespace — your data is never visible to other businesses. Customer query content is hashed before storage. You can delete your data anytime.",
  },
  {
    q: "Do I need a developer?",
    a: "No. Setup takes 15 minutes. Upload your documents, name your AI, copy the widget code. No coding required.",
  },
  {
    q: "Does it work with Tally?",
    a: "Yes. Download our Tally sync agent (one .exe file), install on your Tally machine, and your stock syncs automatically every 15 minutes. For businesses without Tally, we support Vyapar, Petpooja, Marg, Zoho, and universal CSV upload.",
  },
  {
    q: "Can I switch plans?",
    a: "Yes, anytime. Upgrades take effect immediately. Downgrades take effect at the next billing cycle.",
  },
  {
    q: "Is there a setup fee?",
    a: "No. Free 14-day trial, no credit card required. After trial, pay monthly via UPI AutoPay.",
  },
  {
    q: "How does billing work with UPI AutoPay?",
    a: "Set up once at signup. Monthly payment auto-debited on your billing date. GST-compliant invoice emailed and available in dashboard.",
  },
  {
    q: "Does it work on WhatsApp?",
    a: "Yes, on all paid plans. Connect your WhatsApp Business number with our guided setup. Customers message your business number and the AI replies.",
  },
  {
    q: "Does it speak Hindi?",
    a: "Yes — Hindi, English, and Hinglish natively. The AI detects the customer's language and responds in the same language.",
  },
  {
    q: "What if the AI doesn't know an answer?",
    a: "It uses your configured fallback message (e.g. 'Please call us at XXXXX'). The customer is never left hanging. You see all unanswered queries in your dashboard so you can add to your knowledge base.",
  },
  {
    q: "Can I cancel anytime?",
    a: "Yes. Cancel from your dashboard. Your chatbot stops working at the end of your billing cycle. 7-day refund window for new subscriptions.",
  },
]

// ─── Testimonials (from persona details PRD §3.1) ────────────────────────────
export const TESTIMONIALS = [
  {
    name: "Rahul",
    role: "Restaurant Owner, Pune",
    quote: "Earlier I used to get 30-50 WhatsApp messages daily asking 'aaj kya special hai'. Now my Biryani House Bot handles all of them. Staff focuses on food, customers get instant replies.",
    business: "2-outlet South Indian restaurant, 800 WhatsApp contacts",
  },
  {
    name: "Priya",
    role: "Medical Store Owner, Jaipur",
    quote: "Tally syncs automatically every 15 minutes. Customer messages 'Do you have Crocin 500mg?' and gets instant accurate answer. No missed calls, no 'sorry not available' surprises.",
    business: "Standalone medical store, 1,200+ SKUs",
  },
  {
    name: "Arjun",
    role: "Digital Agency Owner, Ahmedabad",
    quote: "I resell MindStack AI to my 15 clients at ₹1,499/month, pay MindStack ₹999/month, keep the margin. ROI was immediate after 5 clients. Multi-client dashboard makes it easy.",
    business: "6-person agency, 15 local business clients",
  },
]

// ─── Integrations content ────────────────────────────────────────────────────
export const INTEGRATIONS = POS_TYPES.map((p) => ({
  name: p.name,
  businessType: p.businessType,
  method: p.integrationMethod,
  syncMode: p.syncMode,
  interval: p.syncInterval,
  available: p.available,
}))

// ─── How it works content (PRD §8.2) ─────────────────────────────────────────
export const HOW_IT_WORKS = [
  {
    step: 1,
    title: "Upload your data",
    desc: "Product catalogues, FAQs, warranty cards, service manuals as PDF/Word/Excel. OCR auto-applied to images.",
    icon: "Upload",
  },
  {
    step: 2,
    title: "Customize your AI",
    desc: "Name it, set tone (formal/friendly/casual), pick brand color, write welcome message. Live preview.",
    icon: "Palette",
  },
  {
    step: 3,
    title: "Share with customers",
    desc: "Copy widget code to website, connect WhatsApp number. Your AI is live in 15 minutes.",
    icon: "Share2",
  },
]

// ─── Social proof (business types) ───────────────────────────────────────────
export const BUSINESS_TYPES_SOCIAL = [
  { label: "Restaurants", icon: "UtensilsCrossed" },
  { label: "Medical Stores", icon: "Pill" },
  { label: "Retail / Kirana", icon: "ShoppingBag" },
  { label: "Salons", icon: "Scissors" },
  { label: "Real Estate", icon: "Building2" },
]
