// Pre-built Campaign Templates — 5 industries × 5 templates = 25 ready-to-use
// WhatsApp campaign sequences. Each template defines a list of steps with:
//   - stepNumber: 1-based index
//   - delayHours: hours after enrollment when this step fires
//   - messageTemplate: the WhatsApp text (supports {name} {business} {city} placeholders)
//   - channel: "whatsapp" | "sms" | "widget"
//   - condition?: optional — only send if the previous step was "read" or "replied"
//
// The templates use real Indian business examples (real city names, INR pricing,
// typical festival cadence) so owners can clone a sequence with one click and
// just swap in their own business name. The dashboard's "Use Template" button
// creates a campaign_sequence row from one of these templates and the engine
// takes over from there.
//
// Industries covered: restaurant, medical_store, electronics, salon, real_estate.
// The 5 templates per industry cover the most common drip patterns: welcome,
// re-engagement, post-purchase, festival, and event-driven sequences.

export type CampaignChannel = "whatsapp" | "sms" | "widget"
export type CampaignCondition = "previous_read" | "previous_replied" | undefined

export interface CampaignStepTemplate {
  stepNumber: number
  delayHours: number
  messageTemplate: string
  channel: CampaignChannel
  condition?: CampaignCondition
}

export interface CampaignTemplate {
  id: string                    // slug, e.g. "restaurant.welcome_series"
  industry: string              // restaurant|medical_store|electronics|salon|real_estate
  name: string                  // "Welcome Series"
  description: string           // one-line summary
  steps: CampaignStepTemplate[]
  recommendedFor?: string[]     // tags: ["new_customers", "festival", ...]
}

// ─── Restaurant ──────────────────────────────────────────────────────────────
const RESTAURANT_TEMPLATES: CampaignTemplate[] = [
  {
    id: "restaurant.welcome_series",
    industry: "restaurant",
    name: "Welcome Series",
    description: "Greet first-time customers, share the menu highlights, then ask for feedback after a week.",
    recommendedFor: ["new_customers"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Namaste {name}! 🙏 Welcome to {business} in {city}. We're thrilled to have you. Here's our menu highlight today: Dal Makhani, Butter Naan, and Paneer Tikka. Reply with 'MENU' to see the full menu. See you soon!",
      },
      {
        stepNumber: 2,
        delayHours: 72, // Day 3
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}! 👋 Today's special at {business}: Hyderabadi Dum Biryani with Mirchi Salan — only ₹220. Available till 10 PM. Reply 'ORDER' to reserve a table for tonight.",
      },
      {
        stepNumber: 3,
        delayHours: 168, // Day 7
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, hope you enjoyed your meal at {business}! 😊 Could you take 30 seconds to share your feedback? Reply with a rating 1-5 or any suggestion. Your words help us serve you better.",
      },
    ],
  },
  {
    id: "restaurant.festival_promo",
    industry: "restaurant",
    name: "Festival Promo",
    description: "Tease a festival offer, send full details two days later, and a last-chance reminder on Day 5.",
    recommendedFor: ["festival", "all_customers"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "{name}! 🎉 Something delicious is coming to {business} this Diwali. Keep an eye out tomorrow — we have a special surprise for our valued customers in {city}.",
      },
      {
        stepNumber: 2,
        delayHours: 48, // Day 2
        channel: "whatsapp",
        messageTemplate:
          "Diwali Special at {business}! 🪔 Family Thali for 4 at ₹599 (regular ₹799). Valid 1-5 Nov. Free Gulab Jamun with every Thali. Reply 'BOOK' to reserve your table for dinner.",
      },
      {
        stepNumber: 3,
        delayHours: 120, // Day 5
        channel: "whatsapp",
        messageTemplate:
          "Last chance {name}! ⏰ Diwali Family Thali offer ends tonight at {business}. Don't miss out — reply 'BOOK' now to grab your table.",
      },
    ],
  },
  {
    id: "restaurant.birthday_treat",
    industry: "restaurant",
    name: "Birthday Treat",
    description: "Wish your customer on their birthday, offer a free dessert, and follow up a week later.",
    recommendedFor: ["birthday", "all_customers"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Happy Birthday {name}! 🎂 From all of us at {business}, {city} — wishing you a year filled with joy. Walk in today with this message and get a FREE dessert with your meal. Valid for the next 7 days. 🎁",
      },
      {
        stepNumber: 2,
        delayHours: 168, // Day 7
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, hope you had a wonderful birthday celebration! 🥳 Did you claim your free dessert at {business}? If not, this is your last reminder — offer expires today. Show this message at the counter.",
      },
    ],
  },
  {
    id: "restaurant.lost_customer_winback",
    industry: "restaurant",
    name: "Lost Customer Winback",
    description: "Re-engage customers who haven't visited in 45+ days with a come-back offer.",
    recommendedFor: ["at_risk", "churned"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, we miss you at {business}! 😔 It's been a while since your last visit. Here's a 20% off coupon just for you: code COMEBACK20. Valid for the next 10 days at our {city} outlet.",
      },
      {
        stepNumber: 2,
        delayHours: 336, // Day 14
        channel: "whatsapp",
        messageTemplate:
          "{name}, your COMEBACK20 coupon at {business} expires in 3 days. Don't miss out — your favourite table is waiting! 🪑 Reply 'BOOK' or call us to reserve.",
      },
    ],
  },
  {
    id: "restaurant.weekend_special",
    industry: "restaurant",
    name: "Weekend Special",
    description: "Push the weekend menu on Friday, send a reservation reminder on Sunday morning.",
    recommendedFor: ["all_customers", "weekend"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Weekend Vibes at {business}! 🎶 This Saturday we're serving live Punjabi Tadka with Sarson Ka Saag, Makki Roti & Lassi. Dinner buffet ₹349 per person. Book your slot now!",
      },
      {
        stepNumber: 2,
        delayHours: 48, // Sunday morning
        channel: "whatsapp",
        messageTemplate:
          "Sunday brunch at {business} is almost full {name}! ⏰ Only 4 slots left for 12-2 PM. Reply 'BRUNCH' to grab one. Live chaat counter + unlimited desserts. ₹299 per head.",
      },
    ],
  },
]

// ─── Medical Store ───────────────────────────────────────────────────────────
const MEDICAL_TEMPLATES: CampaignTemplate[] = [
  {
    id: "medical_store.refill_series",
    industry: "medical_store",
    name: "Refill Series",
    description: "Notify patients their prescription is ready, remind about refill on Day 3, schedule a health check on Day 7.",
    recommendedFor: ["chronic", "refill_due"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Namaste {name}, your prescription is ready for pickup at {business}, {city}. Please collect within 48 hours. Show this message at the counter for fast checkout. 💊",
      },
      {
        stepNumber: 2,
        delayHours: 72, // Day 3
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, gentle reminder — your medicines are still waiting at {business}. 📋 Please pick them up today before 9 PM. Reply 'EXTEND' to hold for 2 more days.",
      },
      {
        stepNumber: 3,
        delayHours: 168, // Day 7
        channel: "whatsapp",
        messageTemplate:
          "{name}, time for your monthly health check-up at {business}. Free BP & sugar check this Saturday 9-11 AM. Reply 'CHECK' to book a slot with our pharmacist. 💉",
      },
    ],
  },
  {
    id: "medical_store.new_patient_welcome",
    industry: "medical_store",
    name: "New Patient Welcome",
    description: "Welcome a first-time patient, share store timings, and follow up after 2 weeks.",
    recommendedFor: ["new_customers"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Welcome to {business}, {name}! 🏥 We're your trusted pharmacy in {city}, open 8 AM - 10 PM daily. We stock prescription medicines, OTC, FMCG, and surgical supplies. Show this chat for 5% off your first bill above ₹500.",
      },
      {
        stepNumber: 2,
        delayHours: 120, // Day 5
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, a quick tip from {business} 💡: Always store your medicines below 25°C and check expiry dates monthly. We offer free home delivery in {city} for orders above ₹300 — just reply 'DELIVER'.",
      },
      {
        stepNumber: 3,
        delayHours: 336, // Day 14
        channel: "whatsapp",
        messageTemplate:
          "{name}, hope you're feeling better! 😊 How was your experience with {business}? Reply with any feedback or suggestion. We're committed to serving {city} with authentic medicines at fair prices.",
      },
    ],
  },
  {
    id: "medical_store.chronic_care",
    industry: "medical_store",
    name: "Chronic Care Follow-up",
    description: "Monthly touchpoints for diabetic/hypertensive patients — check-in, tips, doctor visit nudge.",
    recommendedFor: ["chronic", "diabetic", "hypertensive"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, this is your monthly check-in from {business}. 🩺 Are your current medicines working well? Reply YES or NO. If you have any side effects, our pharmacist is available 9 AM - 9 PM.",
      },
      {
        stepNumber: 2,
        delayHours: 168, // Day 7
        channel: "whatsapp",
        messageTemplate:
          "Tip from {business} 💊: For diabetes patients — take Metformin with meals to reduce stomach upset. Monitor fasting sugar weekly. We stock Accu-Chek strips at ₹850 (box of 50). Reply 'STRIPS' to order.",
      },
      {
        stepNumber: 3,
        delayHours: 720, // Day 30
        channel: "whatsapp",
        messageTemplate:
          "{name}, time for your quarterly doctor visit at {city} clinic? We can help arrange an appointment with Dr. Sharma (MD General Medicine) at {business} tele-consult on Saturdays. Reply 'APPT' to book.",
      },
    ],
  },
  {
    id: "medical_store.vaccination_reminder",
    industry: "medical_store",
    name: "Vaccination Reminder",
    description: "Remind parents about due vaccinations, escalate on Day 7, final notice on Day 14.",
    recommendedFor: ["parents", "vaccination"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, your child's next vaccination (MMR-1) is due this week. 💉 {business} in {city} offers it for ₹450 (includes consultation). Walk in any time between 9 AM - 8 PM. Bring the previous vaccination card.",
      },
      {
        stepNumber: 2,
        delayHours: 168, // Day 7
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, your child's vaccination is now overdue. ⚠️ Delaying can leave your child unprotected. {business} is open till 8 PM today. Reply 'BOOK' to reserve a slot or call 98XXX for assistance.",
      },
      {
        stepNumber: 3,
        delayHours: 336, // Day 14
        channel: "whatsapp",
        messageTemplate:
          "{name}, this is our final reminder for the MMR-1 vaccination at {business}. 🙏 Please don't delay further. We can arrange a home visit (₹100 extra) in {city}. Reply 'HOME' if preferred.",
      },
    ],
  },
  {
    id: "medical_store.health_camp",
    industry: "medical_store",
    name: "Health Camp Invite",
    description: "Promote a free health check-up camp — announce, register, and send last call.",
    recommendedFor: ["all_customers", "camp"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "{name}, {business} is hosting a FREE Health Check-up Camp in {city}! 🏥 Sunday 8-11 AM. Includes BP, Sugar, ECG, BMI, and doctor consultation. Limited to 100 patients.",
      },
      {
        stepNumber: 2,
        delayHours: 72, // Day 3
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, only 40 slots left for the Free Health Camp at {business} this Sunday! ⏰ Reply 'REGISTER' to book your spot. Bring this chat as your entry pass.",
      },
      {
        stepNumber: 3,
        delayHours: 168, // Day 7 (Sunday morning)
        channel: "whatsapp",
        messageTemplate:
          "Last call {name}! 🚨 The Free Health Camp at {business} starts in 2 hours. Walk in directly — we have a few slots left. Show this chat at the registration desk.",
      },
    ],
  },
]

// ─── Electronics ─────────────────────────────────────────────────────────────
const ELECTRONICS_TEMPLATES: CampaignTemplate[] = [
  {
    id: "electronics.post_purchase",
    industry: "electronics",
    name: "Post-Purchase Series",
    description: "Thank-you + warranty info on Day 0, service check at Day 30, accessory offer at Day 60.",
    recommendedFor: ["new_buyers"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Thank you {name} for your purchase at {business}! 🎉 Your product is covered under 1-year manufacturer warranty. Save this chat for warranty claims. For installation help, reply 'INSTALL'. For support, call 98XXX-XXXXX.",
      },
      {
        stepNumber: 2,
        delayHours: 720, // Day 30
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, it's been a month since your purchase from {business}. 🛠️ How is your product performing? Free service check-up available this weekend at our {city} service centre. Reply 'CHECK' to book a slot.",
      },
      {
        stepNumber: 3,
        delayHours: 1440, // Day 60
        channel: "whatsapp",
        messageTemplate:
          "{name}, special offer just for you at {business}! 🎁 15% off on accessories (cases, screen guards, chargers) when you show this message. Valid for 7 days at our {city} store.",
      },
    ],
  },
  {
    id: "electronics.warranty_reminder",
    industry: "electronics",
    name: "Warranty Reminder",
    description: "Remind buyers about warranty status at 11 months, push extension at 11.5 months, final notice at 12 months.",
    recommendedFor: ["warranty_expiring"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, your product from {business} is entering its final warranty month. ⏰ We recommend a free service check-up now to catch any issues while still covered. Reply 'CHECK' to book at our {city} centre.",
      },
      {
        stepNumber: 2,
        delayHours: 360, // Day 15
        channel: "whatsapp",
        messageTemplate:
          "{name}, your warranty expires in 15 days! ⚠️ Extend it for 1 more year at just ₹499 (covers parts + labour). Reply 'EXTEND' and our team at {business} will call you back in 24 hours.",
      },
      {
        stepNumber: 3,
        delayHours: 720, // Day 30
        channel: "whatsapp",
        messageTemplate:
          "Last chance {name}! ⏰ Your product warranty at {business} expires TODAY. After today, any repair will be chargeable. Reply 'EXTEND' now to add 1-year extended warranty for ₹499.",
      },
    ],
  },
  {
    id: "electronics.new_launch_notify",
    industry: "electronics",
    name: "New Launch Notify",
    description: "Tease an upcoming product launch, share launch day details, ask for a review a week later.",
    recommendedFor: ["all_customers", "launch"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "{name}, something exciting is coming to {business}! 📱 The new Samsung Galaxy S25 series launches this Friday at 12 PM. Be the first to grab it — pre-book now with ₹2,000 token (adjustable).",
      },
      {
        stepNumber: 3,
        delayHours: 72, // Day 3 (launch day)
        channel: "whatsapp",
        messageTemplate:
          "IT'S HERE! 🎉 Samsung Galaxy S25 series now available at {business}, {city}. Starting ₹74,999 with free Buds3 worth ₹12,999 for the first 50 customers. Walk in or reply 'ORDER' to book home delivery.",
      },
      {
        stepNumber: 3,
        delayHours: 168, // Day 7
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, hope you're enjoying your new Samsung Galaxy S25! 😊 Could you take 1 minute to share your review on Google? Your feedback helps others choose. Reply 'REVIEW' for the direct link.",
        condition: "previous_read",
      },
    ],
  },
  {
    id: "electronics.service_due",
    industry: "electronics",
    name: "Service Due Reminder",
    description: "Remind customers about AC/TV service before summer, with a discount 2 weeks later.",
    recommendedFor: ["seasonal", "ac_owners"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, summer is approaching in {city}! ☀️ Book your AC service now at {business} — general service ₹499, deep clean ₹899. Early booking ensures faster slots. Reply 'AC SERVICE' to book.",
      },
      {
        stepNumber: 2,
        delayHours: 336, // Day 14
        channel: "whatsapp",
        messageTemplate:
          "{name}, still AC service pending? 😅 {business} is offering 10% off on AC deep-clean service for next 7 days only. Use code SUMMER10. Reply 'BOOK' to schedule a visit at your home in {city}.",
      },
    ],
  },
  {
    id: "electronics.accessory_bundle",
    industry: "electronics",
    name: "Accessory Bundle Offer",
    description: "Suggest a bundle 2 weeks after a phone purchase, escalate to a 25% discount after 4 weeks.",
    recommendedFor: ["recent_buyers"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, protect your new phone with our accessory bundle at {business}! 🎒 Premium case + tempered glass + 25W charger — bundle price ₹1,499 (regular ₹2,200). Reply 'BUNDLE' to order with free home delivery in {city}.",
      },
      {
        stepNumber: 2,
        delayHours: 720, // Day 30
        channel: "whatsapp",
        messageTemplate:
          "Last call {name}! ⏰ The accessory bundle at {business} is now 25% off — just ₹1,124. Use code PROTECT25. Reply 'BUNDLE' to order today. Limited stock at our {city} store.",
      },
    ],
  },
]

// ─── Salon ───────────────────────────────────────────────────────────────────
const SALON_TEMPLATES: CampaignTemplate[] = [
  {
    id: "salon.re_engagement",
    industry: "salon",
    name: "Re-engagement Series",
    description: "Win back customers who haven't visited in 60+ days — we miss you + 20% off, new services, last chance.",
    recommendedFor: ["at_risk", "churned"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, we miss you at {business}! 💇‍♀️ It's been a while since your last visit. Here's 20% off your next service — code MISSYOU20. Valid at our {city} salon for the next 14 days.",
      },
      {
        stepNumber: 2,
        delayHours: 168, // Day 7
        channel: "whatsapp",
        messageTemplate:
          "{name}, we've added new services at {business} since your last visit! ✨ Try our Keratin Treatment (₹2,999), Hydra Facial (₹1,499), or Balayage (₹3,499). Reply 'NEW' to see the full menu with images.",
      },
      {
        stepNumber: 3,
        delayHours: 336, // Day 14
        channel: "whatsapp",
        messageTemplate:
          "Last chance {name}! ⏰ Your MISSYOU20 (20% off) at {business} expires tomorrow. Book now — our senior stylist Riya has 2 slots open this Saturday. Reply 'BOOK' to grab one.",
      },
    ],
  },
  {
    id: "salon.first_visit_welcome",
    industry: "salon",
    name: "First Visit Welcome",
    description: "Thank a first-time customer, share hair care tips, and offer a come-back discount.",
    recommendedFor: ["new_customers"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Thank you {name} for visiting {business} today! 💖 We hope you loved your new look. Save this chat for your next visit. Show it at the counter for 10% off your next service. See you soon at our {city} salon!",
      },
      {
        stepNumber: 2,
        delayHours: 168, // Day 7
        channel: "whatsapp",
        messageTemplate:
          "Hair care tip from {business} 💡: Use a sulphate-free shampoo twice a week to maintain your colour. We stock L'Oréal and Schwarzkopf ranges at 5% off for you. Walk in or reply 'PRODUCT' for home delivery in {city}.",
      },
      {
        stepNumber: 3,
        delayHours: 720, // Day 30
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, time for your next hair cut at {business}? ✂️ Roots showing or split ends? Book this week and get a free hair spa with any service above ₹1,500. Reply 'BOOK' to schedule.",
      },
    ],
  },
  {
    id: "salon.festival_offer",
    industry: "salon",
    name: "Festival Offer",
    description: "Announce a festival offer, push bookings on Day 3, last chance on Day 7.",
    recommendedFor: ["festival", "all_customers"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "{name}, festive season is here at {business}! 🪔 Special Karwa Chauth package: Hair styling + Mehndi + Manicure at ₹1,999 (regular ₹2,800). Limited slots — pre-book now at our {city} salon.",
      },
      {
        stepNumber: 2,
        delayHours: 72, // Day 3
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, only 5 slots left for the Karwa Chauth package at {business}! ⏰ Book today to avoid disappointment. Reply 'KARWA' or call 98XXX-XXXXX. Walk-ins welcome at our {city} location based on availability.",
      },
      {
        stepNumber: 3,
        delayHours: 168, // Day 7
        channel: "whatsapp",
        messageTemplate:
          "Final call {name}! 🚨 Karwa Chauth special at {business} closes tonight. Show this message for last-minute booking. Our senior stylists Priya & Anjali are taking appointments till 9 PM at our {city} salon.",
      },
    ],
  },
  {
    id: "salon.bridal_package",
    industry: "salon",
    name: "Bridal Package",
    description: "Invite brides-to-be for a trial, share package details, push booking confirmation.",
    recommendedFor: ["brides", "wedding_season"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, congratulations on your upcoming wedding! 💍 {business} offers a complete Bridal Package: pre-bridal skin + hair care, mehndi, engagement makeup, wedding day makeup & hair. Reply 'TRIAL' to book a free trial at our {city} salon.",
      },
      {
        stepNumber: 2,
        delayHours: 168, // Day 7
        channel: "whatsapp",
        messageTemplate:
          "{name}, here's the Bridal Package at {business}: 💄 Engagement makeup ₹4,999 | Wedding day HD makeup + hair + draping ₹9,999 | Full package (all 3 functions) ₹24,999. Reply 'BOOK' to confirm your dates.",
      },
      {
        stepNumber: 3,
        delayHours: 336, // Day 14
        channel: "whatsapp",
        messageTemplate:
          "{name}, wedding dates are filling fast at {business}! ⏰ We have only 3 weekend slots left for this season. Confirm your booking with 50% advance and get a free hair spa trial. Reply 'CONFIRM' to lock your date.",
      },
    ],
  },
  {
    id: "salon.membership_promo",
    industry: "salon",
    name: "Membership Promo",
    description: "Promote an annual membership with benefits, follow-up with a discount, and a final push.",
    recommendedFor: ["regular", "vip"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, join the {business} VIP Club! 💎 Annual membership ₹4,999 — includes 12 haircuts, 4 hair spa, 4 facials, 20% off all services, priority booking. Reply 'VIP' to enrol at our {city} salon.",
      },
      {
        stepNumber: 2,
        delayHours: 336, // Day 14
        channel: "whatsapp",
        messageTemplate:
          "{name}, here's a deeper look at the VIP Club benefits at {business} ✨: Free birthday hair spa, free anniversary facial, monthly skin consultation, and an exclusive WhatsApp group for early offers. ₹4,999/year. Reply 'VIP' to join.",
      },
      {
        stepNumber: 3,
        delayHours: 720, // Day 30
        channel: "whatsapp",
        messageTemplate:
          "Last chance {name}! ⏰ VIP Club enrolment at {business} closes this week. Founding members get 2 extra haircuts free. Reply 'VIP' or visit our {city} salon to enrol before slots fill up.",
      },
    ],
  },
]

// ─── Real Estate ────────────────────────────────────────────────────────────
const REAL_ESTATE_TEMPLATES: CampaignTemplate[] = [
  {
    id: "real_estate.lead_nurture",
    industry: "real_estate",
    name: "Lead Nurture Series",
    description: "Project info on Day 0, site visit invite on Day 2, price sheet on Day 5, follow-up call on Day 10.",
    recommendedFor: ["new_leads"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, thank you for your interest in {business}'s latest project in {city}! 🏢 Skyline Residency offers 2/3 BHK flats from ₹45L onwards. RERA approved. Premium amenities: clubhouse, pool, gym. Would you like the e-brochure?",
      },
      {
        stepNumber: 2,
        delayHours: 48, // Day 2
        channel: "whatsapp",
        messageTemplate:
          "{name}, we'd love to show you Skyline Residency in person! 🏗️ Site visit this Saturday 10 AM - 5 PM. Free cab pickup from your location. Reply 'VISIT' with preferred time and we'll arrange everything. Limited slots.",
      },
      {
        stepNumber: 3,
        delayHours: 120, // Day 5
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, here's the complete price sheet for Skyline Residency 📋: 2BHK (820 sqft) ₹45L | 3BHK (1180 sqft) ₹68L | 3BHK Premium (1450 sqft) ₹85L. Bank loan available from SBI, HDFC, ICICI at 8.4% interest. Reply 'EMI' for an EMI calculation.",
      },
      {
        stepNumber: 4,
        delayHours: 240, // Day 10
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, this is Riya from {business}. 📞 I'll give you a quick call tomorrow between 11 AM - 1 PM to discuss any questions you have about Skyline Residency. Reply 'CALL' to confirm or suggest another time. Looking forward to speaking with you!",
      },
    ],
  },
  {
    id: "real_estate.site_visit_followup",
    industry: "real_estate",
    name: "Site Visit Follow-up",
    description: "Thank the lead for visiting, share the brochure, and offer a price discussion call.",
    recommendedFor: ["visited_leads"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, thank you for visiting Skyline Residency today with {business}! 🙏 Hope you liked the sample flat. Here's the e-brochure with floor plans: [link]. Reply 'BROCHURE' to receive a PDF on WhatsApp.",
      },
      {
        stepNumber: 2,
        delayHours: 72, // Day 3
        channel: "whatsapp",
        messageTemplate:
          "{name}, based on your interest in the 3BHK unit, here's a special offer 🎁: only 4 flats left in your preferred tower (B-wing, garden-facing). Current price ₹68L — likely to increase by ₹2L after this weekend. Shall we discuss on a quick call?",
      },
      {
        stepNumber: 3,
        delayHours: 168, // Day 7
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, this is Riya from {business}. 📞 Quick check-in — are you ready to move forward with the 3BHK at Skyline Residency? Special pre-launch pricing ends Friday. Reply 'CALL' for a 10-minute discussion or 'HOLD' if you need more time. No pressure!",
      },
    ],
  },
  {
    id: "real_estate.new_project_launch",
    industry: "real_estate",
    name: "New Project Launch",
    description: "Announce a new project, share brochure, invite to site visit, push booking on Day 10.",
    recommendedFor: ["all_leads", "launch"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "BIG NEWS {name}! 🎉 {business} is launching Palm Greens — premium villas in {city}'s fastest-growing corridor. 3BHK villas from ₹85L. Pre-launch price valid for 30 days only. RERA approved. Reply 'LAUNCH' to receive first-look brochure.",
      },
      {
        stepNumber: 2,
        delayHours: 48, // Day 2
        channel: "whatsapp",
        messageTemplate:
          "{name}, here's the Palm Greens brochure you requested 📄: 3BHK villas (1450 sqft) ₹85L | 4BHK villas (2100 sqft) ₹1.25Cr. Spread over 12 acres with clubhouse, pool, jacuzzi, gym, kids' play area. Bank loan pre-approved.",
      },
      {
        stepNumber: 3,
        delayHours: 120, // Day 5
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, exclusive site visit invite for Palm Greens this weekend! 🏡 Saturday 11 AM. See the model villa, meet our architect, and discuss customisation options. Free cab pickup. Reply 'VISIT' to confirm your slot.",
      },
      {
        stepNumber: 4,
        delayHours: 240, // Day 10
        channel: "whatsapp",
        messageTemplate:
          "{name}, only 7 days left for Palm Greens pre-launch pricing at {business}! ⏰ After this Sunday, prices go up by ₹3-5L. Token amount ₹1L to lock today's price (fully refundable for 7 days). Reply 'TOKEN' to book online or 'CALL' for assistance.",
      },
    ],
  },
  {
    id: "real_estate.price_drop_alert",
    industry: "real_estate",
    name: "Price Drop Alert",
    description: "Notify leads about a price drop, share special offer, push for booking before window closes.",
    recommendedFor: ["warm_leads", "price_sensitive"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "{name}, PRICE DROP at {business}! 📉 Skyline Residency 3BHK now at ₹64L (was ₹68L). Limited to 6 units. Valid till this Sunday only. Reply 'DROP' to grab this price before it goes back up.",
      },
      {
        stepNumber: 2,
        delayHours: 72, // Day 3
        channel: "whatsapp",
        messageTemplate:
          "{name}, special add-on with the Skyline Residency price drop 🎁: Free modular kitchen worth ₹2L + 1-year free maintenance. Only 4 units left at this price. Reply 'BOOK' to reserve yours. EMI starts at ₹52,000/month.",
      },
      {
        stepNumber: 3,
        delayHours: 168, // Day 7
        channel: "whatsapp",
        messageTemplate:
          "FINAL CALL {name}! ⏰ Skyline Residency price drop ends TOMORROW. Only 2 units left at ₹64L. Reply 'HOLD' to reserve a unit for 48 hours with just ₹25,000 token (refundable). Don't miss this window!",
      },
    ],
  },
  {
    id: "real_estate.hot_lead_conversion",
    industry: "real_estate",
    name: "Hot Lead Conversion",
    description: "Urgent 3-step sequence for hot leads — same-day call, visit reminder, token discount.",
    recommendedFor: ["hot_leads"],
    steps: [
      {
        stepNumber: 1,
        delayHours: 0,
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, this is urgent from {business}! 🔥 A 3BHK at Skyline Residency (B-wing, garden-facing) just became available at ₹66L — below market price. Two other buyers are interested. Can I call you in the next 30 minutes to discuss?",
      },
      {
        stepNumber: 2,
        delayHours: 24, // Day 1
        channel: "whatsapp",
        messageTemplate:
          "{name}, the unit at Skyline Residency is still available but won't last beyond today! ⏰ Visit {business} office today before 7 PM with ₹1L token to reserve. Address: Plot 12, MG Road, {city}. Reply 'COMING' so we keep it on hold for you.",
      },
      {
        stepNumber: 3,
        delayHours: 72, // Day 3
        channel: "whatsapp",
        messageTemplate:
          "Hi {name}, last attempt from {business}. 🙏 The Skyline Residency 3BHK at ₹66L is still open. We're offering ₹1L additional discount + free modular kitchen if you confirm before Friday. Reply 'YES' or 'NOT NOW'. If 'NOT NOW', we won't bother you again.",
      },
    ],
  },
]

// ─── Aggregate exports ───────────────────────────────────────────────────────
export const CAMPAIGN_TEMPLATES: CampaignTemplate[] = [
  ...RESTAURANT_TEMPLATES,
  ...MEDICAL_TEMPLATES,
  ...ELECTRONICS_TEMPLATES,
  ...SALON_TEMPLATES,
  ...REAL_ESTATE_TEMPLATES,
]

export function getTemplatesForIndustry(industry: string): CampaignTemplate[] {
  return CAMPAIGN_TEMPLATES.filter((t) => t.industry === industry)
}

export function getTemplateById(id: string): CampaignTemplate | undefined {
  return CAMPAIGN_TEMPLATES.find((t) => t.id === id)
}

export const SUPPORTED_TEMPLATE_INDUSTRIES = [
  "restaurant",
  "medical_store",
  "electronics",
  "salon",
  "real_estate",
]
