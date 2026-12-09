// Reminder Engine — industry-specific reminder rules + automated dispatch.
// Part of the AI Employee vision (Prompt 02).
//
// The reminder engine:
//   1. createDefaultReminderRules(tenantId, businessType)
//        Pre-seeds the tenant with industry-appropriate reminder rules
//        (e.g. medical → refill reminder 5 days before; auto → service due 7 days;
//        salon → appointment reminder 24h before; electronics → warranty expiry 30 days;
//
//   2. checkAndDispatchReminders(tenantId)
//        Scans active ReminderRules for the tenant, runs the matching logic for
//        each rule type (time-based, event-based, behavior-based), and creates
//        ReminderDispatch rows for any matching customer/record.
//        Does NOT send messages — execution is a separate step.
//
//   3. executeReminderDispatches(tenantId)
//        Pulls all pending ReminderDispatch rows whose scheduledAt <= now,
//        sends the personalized message via whatsapp-service.ts (dev = log),
//        marks as sent/failed.
//
//   4. Industry-specific matchers:
//        - medRefillDueSoon(daysBefore)        → MedRefill table
//        - elecWarrantyExpiring(daysBefore)    → ElecSale table (warrantyEndDate)
//        - autoServiceDue(daysBefore)          → AutoVehicle.nextServiceDue
//        - salonAppointmentUpcoming(hoursBefore) → SalonAppointment.scheduledAt
//        - customerBirthdayToday               → Customer.tags parsed for birthDate
//        - customerNoVisitDays(days)           → Customer.lastVisitAt

import { db } from "./db"
import { sendMessage } from "./whatsapp-service"
import { logEvent } from "./api-helpers"

// ─── Reminder rule types ─────────────────────────────────────────────────────
export type TriggerType = "time_based" | "event_based" | "behavior_based"

export interface ReminderRuleInput {
  name: string
  industryType?: string | null
  triggerType: TriggerType
  triggerConfig: Record<string, any> // e.g. { daysBefore: 5, field: "refillDate" }
  messageTemplate: string           // "Hi {name}, your {drugName} refill is due in {days} days."
  channel?: string
  isActive?: boolean
}

// ─── Industry-specific default rules ─────────────────────────────────────────
const INDUSTRY_DEFAULT_RULES: Record<string, Omit<ReminderRuleInput, "industryType">[]> = {
  restaurant: [
    {
      name: "Birthday Wisher",
      triggerType: "event_based",
      triggerConfig: { eventType: "birthday_today" },
      messageTemplate: "Happy Birthday {name}! From all of us at {businessName} — your favourite food spot. Show this message for a free dessert today. 🎂",
    },
    {
      name: "We-Miss-You (No visit 30 days)",
      triggerType: "behavior_based",
      triggerConfig: { eventType: "no_visit_days", days: 30 },
      messageTemplate: "Hi {name}, it's been a while since we saw you at {businessName}. Here's 10% off your next order — reply YES to claim.",
    },
    {
      name: "Today's Special Broadcast (Daily 11 AM)",
      triggerType: "time_based",
      triggerConfig: { cronPattern: "0 11 * * *", action: "daily_special_broadcast" },
      messageTemplate: "Aaj ka special: {specialName} ₹{price}. Order now — reply to this message.",
    },
  ],
  medical_store: [
    {
      name: "Refill Reminder (5 days before due)",
      triggerType: "time_based",
      triggerConfig: { daysBefore: 5, field: "refillDate", source: "MedRefill" },
      messageTemplate: "Hi {name}, your {drugName} refill is due in {days} days. Reply YES to confirm — we'll have it ready for pickup or home delivery.",
    },
    {
      name: "Chronic Patient 90-day Follow-up",
      triggerType: "behavior_based",
      triggerConfig: { eventType: "no_visit_days", days: 90, segment: "chronic" },
      messageTemplate: "Hi {name}, it's been 3 months since your last visit to {businessName}. Would you like to schedule a refill consultation?",
    },
    {
      name: "Medicine Expiry Alert (15 days before)",
      triggerType: "time_based",
      triggerConfig: { daysBefore: 15, field: "expiryDate", source: "MedDrug" },
      messageTemplate: "Internal alert: {drugName} batch expires in {days} days. Please plan clearance sale or return to supplier.",
    },
  ],
  electronics: [
    {
      name: "Warranty Expiry Upsell (30 days before)",
      triggerType: "time_based",
      triggerConfig: { daysBefore: 30, field: "warrantyEndDate", source: "ElecSale" },
      messageTemplate: "Hi {name}, your {productName} warranty expires in {days} days. Extend it for just ₹{price} — protect your device another year. Reply YES.",
    },
    {
      name: "Service-Due Annual Reminder",
      triggerType: "time_based",
      triggerConfig: { daysBefore: 7, field: "warrantyEndDate", source: "ElecSale", action: "annual_service_check" },
      messageTemplate: "Hi {name}, it's been almost a year since you bought {productName}. Book a free health-check at {businessName}. Reply YES.",
    },
  ],
  auto_service: [
    {
      name: "Service Due Reminder (7 days before)",
      triggerType: "time_based",
      triggerConfig: { daysBefore: 7, field: "nextServiceDue", source: "AutoVehicle" },
      messageTemplate: "Hi {name}, your {vehicleMake} {vehicleModel} ({regNumber}) service is due in {days} days. Book a slot — reply YES.",
    },
    {
      name: "Insurance Renewal Reminder (30 days before)",
      triggerType: "time_based",
      triggerConfig: { daysBefore: 30, field: "insuranceExpiry", source: "AutoVehicle" },
      messageTemplate: "Hi {name}, your {vehicleMake} {vehicleModel} insurance expires in {days} days. Need help renewing? Reply YES.",
    },
  ],
  salon: [
    {
      name: "Appointment Reminder (24h before)",
      triggerType: "time_based",
      triggerConfig: { hoursBefore: 24, field: "scheduledAt", source: "SalonAppointment" },
      messageTemplate: "Hi {name}, reminder: your {serviceName} appointment with {stylistName} is tomorrow at {appointmentTime}. Reply YES to confirm or CANCEL to reschedule.",
    },
    {
      name: "Birthday Offer (Free Service)",
      triggerType: "event_based",
      triggerConfig: { eventType: "birthday_today" },
      messageTemplate: "Happy Birthday {name}! Celebrate with a free {serviceName} at {businessName}. Show this message to claim. 🎂",
    },
    {
      name: "Quarterly Visit Reminder (90 days)",
      triggerType: "behavior_based",
      triggerConfig: { eventType: "no_visit_days", days: 90 },
      messageTemplate: "Hi {name}, time for your quarterly {businessName} visit? Reply YES to book your slot.",
    },
  ],
  retail: [
    {
      name: "Kirana Loyalty Customer Birthday",
      triggerType: "event_based",
      triggerConfig: { eventType: "birthday_today" },
      messageTemplate: "Happy Birthday {name}! From {businessName}. Show this message for 100 bonus loyalty points today. 🎂",
    },
    {
      name: "Monthly Reorder Suggestion (30 days)",
      triggerType: "behavior_based",
      triggerConfig: { eventType: "no_visit_days", days: 30 },
      messageTemplate: "Hi {name}, time to restock? Reply YES to see your monthly staples list with current prices.",
    },
  ],
  real_estate: [
    {
      name: "Site Visit Reminder (24h before)",
      triggerType: "time_based",
      triggerConfig: { hoursBefore: 24, field: "scheduledAt", source: "CrmSiteVisit" },
      messageTemplate: "Hi {name}, reminder: your site visit for {propertyName} at {location} is tomorrow at {visitTime}. Reply YES to confirm.",
    },
    {
      name: "Lead Follow-up (3 days no contact)",
      triggerType: "behavior_based",
      triggerConfig: { eventType: "no_contact_days", days: 3 },
      messageTemplate: "Hi {name}, just following up on your interest in {propertyName}. Shall I share more details or schedule a site visit?",
    },
  ],
  travel: [
    {
      name: "Trip Departure Reminder (24h before)",
      triggerType: "time_based",
      triggerConfig: { hoursBefore: 24, field: "travelDate", source: "TravelBooking" },
      messageTemplate: "Hi {name}, your {destination} trip starts tomorrow! Pickup at {pickupTime}. Reply YES to confirm. Bon voyage!",
    },
    {
      name: "Passport Expiry Alert (6 months before)",
      triggerType: "time_based",
      triggerConfig: { daysBefore: 180, field: "passportExpiry", source: "TravelCustomer" },
      messageTemplate: "Hi {name}, your passport expires in 6 months. Renew soon to keep your travel plans on track.",
    },
  ],
  agency: [
    {
      name: "Client Renewal Reminder (30 days before)",
      triggerType: "time_based",
      triggerConfig: { daysBefore: 30, field: "endDate", source: "AgencyClient" },
      messageTemplate: "Hi {contactName}, your {clientName} MindStack subscription renews in 30 days. Plz confirm renewal.",
    },
  ],
}

// ─── Create industry-specific default rules ──────────────────────────────────
export async function createDefaultReminderRules(tenantId: string, businessType: string) {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { id: true, businessType: true } })
  if (!tenant) throw new Error("Tenant not found")

  // Idempotent — skip if rules already exist
  const existingCount = await db.reminderRule.count({ where: { tenantId } })
  if (existingCount > 0) {
    return { created: 0, total: existingCount, message: "Rules already exist — skipped." }
  }

  const defaults = INDUSTRY_DEFAULT_RULES[businessType] || INDUSTRY_DEFAULT_RULES.retail
  const created: any[] = []
  for (const rule of defaults) {
    const r = await db.reminderRule.create({
      data: {
        tenantId,
        name: rule.name,
        industryType: businessType,
        triggerType: rule.triggerType,
        triggerConfig: JSON.stringify(rule.triggerConfig),
        messageTemplate: rule.messageTemplate,
        channel: rule.channel || "whatsapp",
        isActive: rule.isActive !== false,
      },
    })
    created.push(r)
  }

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: { action: "default_reminder_rules_created", businessType, count: created.length },
  }).catch(() => {})

  return { created: created.length, total: created.length, rules: created }
}

// ─── Check all active rules + create dispatches (no sending yet) ─────────────
export async function checkAndDispatchReminders(tenantId: string): Promise<{ checked: number; created: number }> {
  const rules = await db.reminderRule.findMany({ where: { tenantId, isActive: true } })
  let totalCreated = 0
  for (const rule of rules) {
    let config: any = {}
    try { config = JSON.parse(rule.triggerConfig) } catch {}
    try {
      const created = await runRuleMatcher(rule, config)
      totalCreated += created
    } catch (e) {
      console.error(`[reminder-engine] rule ${rule.id} (${rule.name}) matcher failed:`, e)
    }
  }
  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: { action: "reminders_checked", rulesChecked: rules.length, dispatchesCreated: totalCreated },
  }).catch(() => {})
  return { checked: rules.length, created: totalCreated }
}

// ─── Rule matcher dispatcher ─────────────────────────────────────────────────
async function runRuleMatcher(rule: any, config: any): Promise<number> {
  if (rule.triggerType === "time_based") {
    return matchTimeBasedRule(rule, config)
  }
  if (rule.triggerType === "event_based") {
    return matchEventBasedRule(rule, config)
  }
  if (rule.triggerType === "behavior_based") {
    return matchBehaviorBasedRule(rule, config)
  }
  return 0
}

// ─── Time-based rules (look at date fields across industry tables) ────────────
async function matchTimeBasedRule(rule: any, config: any): Promise<number> {
  const now = new Date()
  const tenantId = rule.tenantId
  const source = config.source
  const field = config.field
  const daysBefore = Number(config.daysBefore || 0)
  const hoursBefore = Number(config.hoursBefore || 0)
  const leadMs = (daysBefore * 24 * 60 * 60 * 1000) + (hoursBefore * 60 * 60 * 1000)
  const windowMs = 24 * 60 * 60 * 1000 // 24h window (so we don't double-fire across runs same day)

  // Target date window: events where (eventDate - lead) is within last 24h
  // i.e. eventDate is between (now + lead - window) and (now + lead)
  const targetFrom = new Date(now.getTime() + leadMs - windowMs)
  const targetTo = new Date(now.getTime() + leadMs)

  let matches: { customerId: string | null; customerName: string; customerPhone: string; context: Record<string, any> }[] = []

  if (source === "MedRefill" && field === "refillDate") {
    const refills = await db.medRefill.findMany({
      where: { tenantId, refillDate: { gte: targetFrom, lte: targetTo }, status: { in: ["pending", "sent"] } },
      select: { id: true, patientName: true, patientPhone: true, drugName: true, dosage: true, refillDate: true },
    })
    matches = refills.map((r) => ({
      customerId: null,
      customerName: r.patientName,
      customerPhone: r.patientPhone,
      context: { drugName: r.drugName, dosage: r.dosage, refillDate: r.refillDate.toISOString().slice(0, 10) },
    }))
  } else if (source === "MedDrug" && field === "expiryDate") {
    const drugs = await db.medDrug.findMany({
      where: { tenantId, expiryDate: { gte: targetFrom, lte: targetTo } },
      select: { id: true, name: true, batchNumber: true, expiryDate: true, stockQuantity: true },
    })
    matches = drugs.map((d) => ({
      customerId: null,
      customerName: "Pharmacist",
      customerPhone: "", // internal alert — no real recipient
      context: { drugName: d.name, batchNumber: d.batchNumber, expiryDate: d.expiryDate?.toISOString().slice(0, 10), stock: d.stockQuantity },
    }))
  } else if (source === "ElecSale" && field === "warrantyEndDate") {
    const sales = await db.elecSale.findMany({
      where: { tenantId, warrantyEndDate: { gte: targetFrom, lte: targetTo }, status: "sold" },
      select: { id: true, customerName: true, customerPhone: true, productName: true, warrantyEndDate: true, salePrice: true },
    })
    // Find Customer records by phone for customerId linkage
    const phones = sales.map((s) => s.customerPhone).filter(Boolean)
    const customers = phones.length > 0
      ? await db.customer.findMany({ where: { tenantId, phone: { in: phones } }, select: { id: true, phone: true } })
      : []
    const byPhone = new Map(customers.map((c) => [c.phone!, c]))
    matches = sales.map((s) => ({
      customerId: byPhone.get(s.customerPhone)?.id || null,
      customerName: s.customerName,
      customerPhone: s.customerPhone,
      context: { productName: s.productName, warrantyEndDate: s.warrantyEndDate.toISOString().slice(0, 10), price: Math.round((s.salePrice || 0) * 0.05) /* 5% of sale price as warranty extension estimate */ },
    }))
  } else if (source === "AutoVehicle" && field === "nextServiceDue") {
    const vehicles = await db.autoVehicle.findMany({
      where: { tenantId, nextServiceDue: { gte: targetFrom, lte: targetTo } },
      select: { id: true, regNumber: true, make: true, model: true, ownerName: true, ownerPhone: true, nextServiceDue: true },
    })
    const phones = vehicles.map((v) => v.ownerPhone).filter(Boolean)
    const customers = phones.length > 0
      ? await db.customer.findMany({ where: { tenantId, phone: { in: phones } }, select: { id: true, phone: true } })
      : []
    const byPhone = new Map(customers.map((c) => [c.phone!, c]))
    matches = vehicles.map((v) => ({
      customerId: byPhone.get(v.ownerPhone)?.id || null,
      customerName: v.ownerName,
      customerPhone: v.ownerPhone,
      context: { vehicleMake: v.make, vehicleModel: v.model, regNumber: v.regNumber, nextServiceDue: v.nextServiceDue?.toISOString().slice(0, 10) },
    }))
  } else if (source === "SalonAppointment" && field === "scheduledAt") {
    const appts = await db.salonAppointment.findMany({
      where: { tenantId, scheduledAt: { gte: targetFrom, lte: targetTo }, status: "booked" },
      include: { service: { select: { name: true } }, stylist: { select: { name: true } } },
    })
    const phones = appts.map((a) => a.customerPhone).filter(Boolean)
    const customers = phones.length > 0
      ? await db.customer.findMany({ where: { tenantId, phone: { in: phones } }, select: { id: true, phone: true } })
      : []
    const byPhone = new Map(customers.map((c) => [c.phone!, c]))
    matches = appts.map((a) => ({
      customerId: byPhone.get(a.customerPhone)?.id || null,
      customerName: a.customerName,
      customerPhone: a.customerPhone,
      context: {
        serviceName: a.service?.name || "service",
        stylistName: a.stylist?.name || "any stylist",
        appointmentTime: a.scheduledAt.toLocaleString("en-IN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" }),
      },
    }))
  } else if (source === "CrmSiteVisit" && field === "scheduledAt") {
    // Real estate site visits
    const visits = await db.crmSiteVisit.findMany({
      where: { tenantId, scheduledAt: { gte: targetFrom, lte: targetTo }, status: "scheduled" },
      include: {
        lead: { select: { name: true, phone: true } },
        property: { select: { title: true, location: true } },
      },
    })
    matches = visits.map((v) => ({
      customerId: null,
      customerName: v.lead?.name || "Prospect",
      customerPhone: v.lead?.phone || "",
      context: {
        propertyName: v.property?.title || "Property",
        location: v.property?.location || "",
        visitTime: v.scheduledAt.toLocaleString("en-IN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" }),
      },
    }))
  } else if (source === "TravelBooking" && field === "travelDate") {
    const bookings = await db.travelBooking.findMany({
      where: { tenantId, travelDate: { gte: targetFrom, lte: targetTo }, status: { in: ["confirmed", "pending"] } },
      select: { id: true, customerName: true, customerPhone: true, destination: true, packageName: true, travelDate: true },
    })
    matches = bookings.map((b) => ({
      customerId: null,
      customerName: b.customerName,
      customerPhone: b.customerPhone,
      context: {
        destination: b.destination,
        packageName: b.packageName,
        pickupTime: "9 AM",
      },
    }))
  } else if (source === "TravelCustomer" && field === "passportExpiry") {
    const customers = await db.travelCustomer.findMany({
      where: { tenantId, passportExpiry: { gte: targetFrom, lte: targetTo } },
      select: { id: true, name: true, phone: true, passportExpiry: true },
    })
    matches = customers.map((c) => ({
      customerId: null,
      customerName: c.name,
      customerPhone: c.phone,
      context: { passportExpiry: c.passportExpiry?.toISOString().slice(0, 10) },
    }))
  } else if (source === "AgencyClient" && field === "endDate") {
    const clients = await db.agencyClient.findMany({
      where: { tenantId, endDate: { gte: targetFrom, lte: targetTo }, status: "active" },
      select: { id: true, clientName: true, contactName: true, contactPhone: true, endDate: true },
    })
    matches = clients.map((c) => ({
      customerId: null,
      customerName: c.contactName,
      customerPhone: c.contactPhone,
      context: { clientName: c.clientName, endDate: c.endDate?.toISOString().slice(0, 10) },
    }))
  }

  // Compute the days/hours-to-event for {days} / {hours} template vars
  let created = 0
  for (const m of matches) {
    if (!m.customerPhone) continue // skip phone-less internal alerts

    // Dedupe — don't re-create if a pending dispatch exists for same rule + phone + same day
    const existing = await db.reminderDispatch.findFirst({
      where: {
        reminderRuleId: rule.id,
        customerPhone: m.customerPhone,
        scheduledAt: { gte: new Date(now.getTime() - windowMs) },
        status: { in: ["pending", "sent"] },
      },
      select: { id: true },
    })
    if (existing) continue

    const message = renderTemplate(rule.messageTemplate, {
      name: m.customerName.split(" ")[0] || "there",
      businessName: (await getTenantName(tenantId)),
      days: daysBefore,
      hours: hoursBefore,
      ...m.context,
    })

    const dispatch = await db.reminderDispatch.create({
      data: {
        reminderRuleId: rule.id,
        tenantId,
        customerId: m.customerId,
        customerPhone: m.customerPhone,
        customerName: m.customerName,
        message,
        scheduledAt: now,
        status: "pending",
      },
    })
    created++
    void dispatch
  }
  return created
}

// ─── Event-based rules (birthday, fee overdue, etc.) ─────────────────────────
async function matchEventBasedRule(rule: any, config: any): Promise<number> {
  const now = new Date()
  const tenantId = rule.tenantId
  const eventType = config.eventType
  let matches: { customerId: string | null; customerName: string; customerPhone: string; context: Record<string, any> }[] = []

  if (eventType === "birthday_today") {
    // Customer.tags is JSON array — we store {birthDate: "MM-DD"} or {birthday: "MM-DD"} in tags
    const customers = await db.customer.findMany({
      where: { tenantId, isOptedIn: true, phone: { not: null }, tags: { not: null } },
      select: { id: true, name: true, phone: true, tags: true },
    })
    const todayMonthDay = `${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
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
        // Birthday format can be "MM-DD" (5 chars) or "YYYY-MM-DD" (10 chars).
        // Normalize to MM-DD before comparing with today's MM-DD.
        const mmdd =
          birthday.length === 10 ? birthday.slice(5) : birthday
        if (mmdd === todayMonthDay) {
          matches.push({
            customerId: c.id,
            customerName: c.name || "there",
            customerPhone: c.phone!,
            context: { birthDate: birthday },
          })
        }
      } catch {}
    }
  } else if (eventType === "fee_overdue") {
    const daysLate = Number(config.daysLate || 5)
    const cutoff = new Date(now.getTime() - daysLate * 24 * 60 * 60 * 1000)
    for (const f of fees) {
      // Prefer parent phone for fee reminders, fall back to student phone
      const phone = f.student.parentPhone || f.student.phone
      if (!phone) continue
      matches.push({
        customerId: null,
        customerName: f.student.parentName || f.student.name,
        customerPhone: phone,
        context: {
          studentName: f.student.name,
          courseName: f.student.courseName || "the course",
          amount: f.amount,
          dueDate: f.dueDate?.toISOString().slice(0, 10),
          days: daysLate,
        },
      })
    }
  }

  let created = 0
  for (const m of matches) {
    // Dedupe by day for birthday; by week for fee overdue
    const windowMs = eventType === "fee_overdue" ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000
    const existing = await db.reminderDispatch.findFirst({
      where: {
        reminderRuleId: rule.id,
        customerPhone: m.customerPhone,
        scheduledAt: { gte: new Date(now.getTime() - windowMs) },
        status: { in: ["pending", "sent"] },
      },
      select: { id: true },
    })
    if (existing) continue

    const message = renderTemplate(rule.messageTemplate, {
      name: m.customerName.split(" ")[0] || "there",
      businessName: (await getTenantName(tenantId)),
      ...m.context,
    })

    await db.reminderDispatch.create({
      data: {
        reminderRuleId: rule.id,
        tenantId,
        customerId: m.customerId,
        customerPhone: m.customerPhone,
        customerName: m.customerName,
        message,
        scheduledAt: now,
        status: "pending",
      },
    })
    created++
  }
  return created
}

// ─── Behavior-based rules (no-visit X days, no-contact X days, etc.) ──────────
async function matchBehaviorBasedRule(rule: any, config: any): Promise<number> {
  const now = new Date()
  const tenantId = rule.tenantId
  const eventType = config.eventType
  let matches: { customerId: string | null; customerName: string; customerPhone: string; context: Record<string, any> }[] = []

  if (eventType === "no_visit_days") {
    const days = Number(config.days || 30)
    const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
    const where: any = {
      tenantId,
      isOptedIn: true,
      phone: { not: null },
      OR: [
        { lastVisitAt: { lt: cutoff } },
        { lastVisitAt: null, createdAt: { lt: cutoff } },
      ],
    }
    if (config.segment) where.segment = config.segment
    const customers = await db.customer.findMany({
      where,
      select: { id: true, name: true, phone: true, lastVisitAt: true, segment: true },
      take: 200, // cap per run
    })
    matches = customers.map((c) => ({
      customerId: c.id,
      customerName: c.name || "there",
      customerPhone: c.phone!,
      context: { days, lastVisit: c.lastVisitAt?.toISOString().slice(0, 10) || "never" },
    }))
  } else if (eventType === "no_contact_days") {
    // Real-estate: leads with no follow-up in X days
    const days = Number(config.days || 3)
    const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
    const leads = await db.crmLead.findMany({
      where: { tenantId, status: { in: ["new", "contacted", "qualified"] } },
      select: { id: true, name: true, phone: true, lastContactedAt: true },
    })
    for (const l of leads) {
      if (!l.phone) continue
      const lastContact = l.lastContactedAt || new Date(0)
      if (lastContact < cutoff) {
        matches.push({
          customerId: null,
          customerName: l.name || "Prospect",
          customerPhone: l.phone,
          context: { days, lastContact: l.lastContactedAt?.toISOString().slice(0, 10) || "never" },
        })
      }
    }
  }

  let created = 0
  for (const m of matches) {
    // Dedupe by 7 days — don't spam the same "we miss you" message daily
    const existing = await db.reminderDispatch.findFirst({
      where: {
        reminderRuleId: rule.id,
        customerPhone: m.customerPhone,
        scheduledAt: { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) },
        status: { in: ["pending", "sent"] },
      },
      select: { id: true },
    })
    if (existing) continue

    const message = renderTemplate(rule.messageTemplate, {
      name: m.customerName.split(" ")[0] || "there",
      businessName: (await getTenantName(tenantId)),
      ...m.context,
    })

    await db.reminderDispatch.create({
      data: {
        reminderRuleId: rule.id,
        tenantId,
        customerId: m.customerId,
        customerPhone: m.customerPhone,
        customerName: m.customerName,
        message,
        scheduledAt: now,
        status: "pending",
      },
    })
    created++
  }
  return created
}

// ─── Execute all pending dispatches (sends messages) ─────────────────────────
export async function executeReminderDispatches(tenantId: string): Promise<{ sent: number; failed: number; skipped: number }> {
  const now = new Date()
  const pending = await db.reminderDispatch.findMany({
    where: { tenantId, status: "pending", scheduledAt: { lte: now } },
    take: 500,
    orderBy: { scheduledAt: "asc" },
  })

  let sent = 0
  let failed = 0
  let skipped = 0

  for (const d of pending) {
    if (!d.customerPhone) {
      skipped++
      await db.reminderDispatch.update({ where: { id: d.id }, data: { status: "skipped", error: "No phone" } })
      continue
    }
    try {
      const result = await sendMessage(d.customerPhone, d.message, undefined)
      if (result.success) {
        sent++
        await db.reminderDispatch.update({
          where: { id: d.id },
          data: { status: "sent", sentAt: new Date() },
        })
      } else {
        failed++
        await db.reminderDispatch.update({
          where: { id: d.id },
          data: { status: "failed", error: result.error || "Unknown error" },
        })
      }
    } catch (e: any) {
      failed++
      await db.reminderDispatch.update({
        where: { id: d.id },
        data: { status: "failed", error: e?.message || String(e) },
      })
    }
    // 200ms spacing
    await new Promise((r) => setTimeout(r, 200))
  }

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: { action: "reminder_dispatches_executed", sent, failed, skipped, total: pending.length },
  }).catch(() => {})

  return { sent, failed, skipped }
}

// ─── Helper: list rules + dispatches for a tenant ────────────────────────────
export async function listReminderRules(tenantId: string, onlyActive = false) {
  const where: any = { tenantId }
  if (onlyActive) where.isActive = true
  return db.reminderRule.findMany({
    where,
    orderBy: { createdAt: "asc" },
    include: { _count: { select: { dispatches: true } } },
  })
}

export async function listReminderDispatches(tenantId: string, status?: string, limit = 50) {
  const where: any = { tenantId }
  if (status) where.status = status
  return db.reminderDispatch.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { reminderRule: { select: { name: true } } },
  })
}

// ─── CRUD for rules ───────────────────────────────────────────────────────────
export async function createReminderRule(tenantId: string, input: ReminderRuleInput) {
  return db.reminderRule.create({
    data: {
      tenantId,
      name: input.name,
      industryType: input.industryType || null,
      triggerType: input.triggerType,
      triggerConfig: JSON.stringify(input.triggerConfig),
      messageTemplate: input.messageTemplate,
      channel: input.channel || "whatsapp",
      isActive: input.isActive !== false,
    },
  })
}

export async function updateReminderRule(tenantId: string, ruleId: string, patch: Partial<ReminderRuleInput> & { isActive?: boolean }) {
  const existing = await db.reminderRule.findFirst({ where: { id: ruleId, tenantId } })
  if (!existing) throw new Error("Rule not found")
  const data: any = {}
  if (patch.name !== undefined) data.name = patch.name
  if (patch.industryType !== undefined) data.industryType = patch.industryType
  if (patch.triggerType !== undefined) data.triggerType = patch.triggerType
  if (patch.triggerConfig !== undefined) data.triggerConfig = JSON.stringify(patch.triggerConfig)
  if (patch.messageTemplate !== undefined) data.messageTemplate = patch.messageTemplate
  if (patch.channel !== undefined) data.channel = patch.channel
  if (patch.isActive !== undefined) data.isActive = patch.isActive
  return db.reminderRule.update({ where: { id: ruleId }, data })
}

export async function deleteReminderRule(tenantId: string, ruleId: string) {
  const existing = await db.reminderRule.findFirst({ where: { id: ruleId, tenantId } })
  if (!existing) throw new Error("Rule not found")
  await db.reminderRule.delete({ where: { id: ruleId } })
  return { success: true }
}

// ─── Helper: render {placeholder} template ───────────────────────────────────
function renderTemplate(template: string, vars: Record<string, any>): string {
  return template.replace(/\{(\w+)\}/g, (match, key) => {
    const v = vars[key]
    if (v === undefined || v === null) return match
    if (typeof v === "object") return JSON.stringify(v)
    return String(v)
  })
}

// Cache tenant names to avoid round-trips per-dispatch
const tenantNameCache = new Map<string, string>()
async function getTenantName(tenantId: string): Promise<string> {
  if (tenantNameCache.has(tenantId)) return tenantNameCache.get(tenantId)!
  const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { name: true } })
  const name = t?.name || "us"
  tenantNameCache.set(tenantId, name)
  return name
}
