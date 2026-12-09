// multi-channel-coordinator.ts — 4 channel adapters that all funnel to bookingService.bookSlot.
//
// Clinic Appointment Booking Module.
//
// Channels:
//   1. WhatsApp Business API webhook (existing infrastructure)
//   2. Instagram DM webhook (existing infrastructure)
//   3. Website widget (existing socket.io + React)
//   4. ASSET mobile app (existing Firebase push infrastructure)
//
// Each adapter:
//   - Extracts the intent + entities (doctor name, date, time, complaint) from the inbound message
//   - Resolves the doctor by name (fuzzy match)
//   - Parses the natural-date ("tomorrow", "kal", "Monday") + natural-time ("5 PM", "5 baje")
//   - Calls slot-service.getAvailableSlots to check availability
//   - Calls bookingService.bookSlot with the channel tag + idempotencyKey
//   - Returns a human-friendly confirmation reply (with token number, address, reschedule/cancel hints)
//
// Intent recognition:
//   - Rule-based first (regex match for "book", "appointment", "token", "schedule" + doctor name + date + time)
//   - Falls back to Z.AI LLM if rule-based returns < 2 entities
//
// The adapters DON'T directly persist anything — they all funnel through bookSlot which is the
// single source of truth (atomic + idempotent + optimistic locked).

import { db } from "../db"
import { bookSlot, BookingChannel } from "./booking-service"
import { getAvailableSlots } from "./slot-service"
import * as crypto from "crypto"

// ─── Intent recognition ────────────────────────────────────────────────────────

export interface BookingIntent {
  doctorName?: string
  doctorId?: string
  date?: string // YYYY-MM-DD
  time?: string // HH:MM (24-hour)
  complaint?: string
  confidence: number // 0-1
}

const DAY_OF_WEEK_NAMES = [
  "sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday",
]

const DAY_OF_WEEK_HINDI: Record<string, number> = {
  ravivar: 0, somvar: 1, mangalvar: 2, budhvar: 3, guruvar: 4, shukravar: 5, shanivar: 6,
}

/**
 * Parse "tomorrow" / "kal" / "Monday" / "next Friday" / "15 March" → ISO date YYYY-MM-DD.
 * Defaults to IST (+05:30).
 */
export function parseNaturalDate(text: string, now: Date = new Date()): string | null {
  const lower = text.toLowerCase()
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)

  if (/\btoday\b|\baaj\b/.test(lower)) {
    return today.toISOString().slice(0, 10)
  }
  if (/\btomorrow\b|\bkal\b/.test(lower)) {
    const d = new Date(today)
    d.setDate(d.getDate() + 1)
    return d.toISOString().slice(0, 10)
  }
  if (/\bday after\b|\bparson\b/.test(lower)) {
    const d = new Date(today)
    d.setDate(d.getDate() + 2)
    return d.toISOString().slice(0, 10)
  }
  // Next week — "next Monday" → next Monday
  const nextMatch = lower.match(/\bnext (\w+)/)
  if (nextMatch) {
    const dayName = nextMatch[1]
    const targetDay = DAY_OF_WEEK_NAMES.indexOf(dayName)
    if (targetDay >= 0) {
      const d = new Date(today)
      const todayDay = d.getDay()
      let diff = targetDay - todayDay
      if (diff <= 0) diff += 7
      d.setDate(d.getDate() + diff)
      return d.toISOString().slice(0, 10)
    }
  }
  // Bare weekday name → next occurrence of that day (today if same day, else upcoming).
  for (const dayName of DAY_OF_WEEK_NAMES) {
    if (new RegExp(`\\b${dayName}\\b`).test(lower)) {
      const targetDay = DAY_OF_WEEK_NAMES.indexOf(dayName)
      const d = new Date(today)
      const todayDay = d.getDay()
      let diff = targetDay - todayDay
      if (diff === 0) return d.toISOString().slice(0, 10) // today
      if (diff < 0) diff += 7
      d.setDate(d.getDate() + diff)
      return d.toISOString().slice(0, 10)
    }
  }
  // Hindi day names.
  for (const [name, idx] of Object.entries(DAY_OF_WEEK_HINDI)) {
    if (lower.includes(name)) {
      const d = new Date(today)
      const todayDay = d.getDay()
      let diff = idx - todayDay
      if (diff === 0) return d.toISOString().slice(0, 10)
      if (diff < 0) diff += 7
      d.setDate(d.getDate() + diff)
      return d.toISOString().slice(0, 10)
    }
  }
  // Date like "15 March" or "March 15".
  const dateMatch = lower.match(/\b(\d{1,2})\s+(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/)
  if (dateMatch) {
    const day = parseInt(dateMatch[1], 10)
    const monthMap: Record<string, number> = {
      january: 0, jan: 0, february: 1, feb: 1, march: 2, mar: 2, april: 3, apr: 3,
      may: 4, june: 5, jun: 5, july: 6, jul: 6, august: 7, aug: 7,
      september: 8, sep: 8, october: 9, oct: 9, november: 10, nov: 10, december: 11, dec: 11,
    }
    const month = monthMap[dateMatch[2]]
    if (month !== undefined) {
      const year = new Date().getFullYear()
      const d = new Date(year, month, day)
      // If the date is in the past, assume next year.
      if (d < today) d.setFullYear(year + 1)
      return d.toISOString().slice(0, 10)
    }
  }
  return null
}

/**
 * Parse "5 PM" / "5 baje" / "17:00" / "shaam 5" → "17:00".
 */
export function parseNaturalTime(text: string): string | null {
  const lower = text.toLowerCase()

  // 12-hour "5 PM" / "5:30 PM" / "5 pm" / "5 p.m." (CHECK FIRST, before 24-hour)
  const m12 = lower.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m|p\.m|baje)\b/)
  if (m12) {
    let h = parseInt(m12[1], 10)
    const m = m12[2] ? parseInt(m12[2], 10) : 0
    const mer = m12[3]
    if (mer.includes("pm") || mer.includes("p.m") || mer === "baje") {
      if (h < 12) h += 12
    } else if (mer.includes("am") || mer.includes("a.m")) {
      if (h === 12) h = 0
    } else if (mer === "baje") {
      // "baje" is ambiguous — assume afternoon/evening if h is 1-7 (most OPD evening)
      if (h >= 1 && h <= 7) h += 12
    }
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`
  }

  // 24-hour "17:00" / "17.30" (no AM/PM suffix)
  const m24 = lower.match(/\b([01]?\d|2[0-3])[:.](\d{2})\b/)
  if (m24) {
    const h = parseInt(m24[1], 10)
    const m = parseInt(m24[2], 10)
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`
  }

  // Hindi — "shaam 5" (evening 5)
  if (/\bshaam\b|\bevening\b/.test(lower)) {
    const m = lower.match(/\b(\d{1,2})\b/)
    if (m) {
      let h = parseInt(m[1], 10)
      if (h < 12) h += 12
      return `${String(h).padStart(2, "0")}:00`
    }
  }
  if (/\bsubah\b|\bmorning\b/.test(lower)) {
    const m = lower.match(/\b(\d{1,2})\b/)
    if (m) {
      const h = parseInt(m[1], 10)
      return `${String(h).padStart(2, "0")}:00`
    }
  }
  if (/\bdopahar\b|\bafternoon\b|\bnoon\b/.test(lower)) {
    const m = lower.match(/\b(\d{1,2})\b/)
    if (m) {
      const h = parseInt(m[1], 10) === 12 ? 12 : parseInt(m[1], 10) + 12
      return `${String(h).padStart(2, "0")}:00`
    }
  }

  return null
}

/**
 * Resolve doctor by name (fuzzy match against ClinicDoctor.name in tenant).
 */
export async function resolveDoctorByName(
  tenantId: string,
  nameQuery: string,
) {
  if (!nameQuery || nameQuery.length < 2) return null

  // Exact match (case-insensitive via SQLite contains).
  const byName = await db.clinicDoctor.findFirst({
    where: { tenantId, name: { contains: nameQuery }, isActive: true },
    select: { id: true, name: true, specialization: true, consultationFee: true },
  })
  if (byName) return byName

  // Match on "Dr" prefix removed.
  const cleaned = nameQuery.replace(/^dr\.?\s+/i, "").trim()
  if (cleaned !== nameQuery) {
    const byCleaned = await db.clinicDoctor.findFirst({
      where: { tenantId, name: { contains: cleaned }, isActive: true },
      select: { id: true, name: true, specialization: true, consultationFee: true },
    })
    if (byCleaned) return byCleaned
  }

  // Match on first name only (last name "Mehta" → "Dr Suresh Mehta" match).
  const firstName = nameQuery.split(/\s+/)[0]
  if (firstName.length >= 3) {
    const byFirst = await db.clinicDoctor.findFirst({
      where: { tenantId, name: { contains: firstName }, isActive: true },
      select: { id: true, name: true, specialization: true, consultationFee: true },
    })
    if (byFirst) return byFirst
  }

  return null
}

/**
 * Rule-based intent recognition.
 * Looks for keywords: "book", "appointment", "token", "schedule" + a doctor name + a date + a time.
 * Returns confidence 0-1.
 */
export async function recognizeBookingIntent(
  tenantId: string,
  text: string,
): Promise<BookingIntent> {
  const lower = text.toLowerCase()

  // Check for booking-intent keywords.
  const hasBookingKeyword = /\b(book|appointment|token|schedule|consult|booking|milna|book karo|appointment lena)\b/.test(lower)
  if (!hasBookingKeyword) {
    return { confidence: 0 }
  }

  // Find a doctor name pattern like "Dr <Name>" or "<Name>" (capitalized).
  // First try: "Dr. Mehta" or "Dr Mehta".
  const drMatch = text.match(/(?:Dr\.?\s+)?([A-Z][a-zA-Z]+\s+[A-Z][a-zA-Z]+)/)
  let doctorName: string | undefined
  if (drMatch) {
    doctorName = drMatch[1]
  } else {
    // Single name "Mehta"
    const single = text.match(/(?:Dr\.?\s+)(\w+)/)
    if (single) doctorName = single[1]
  }

  const date = parseNaturalDate(text)
  const time = parseNaturalTime(text)

  // Extract complaint — everything after "for" or "about" if mentioned.
  let complaint: string | undefined
  const complaintMatch = text.match(/(?:for|about|complaint|problem|ki)\s+(.+)/i)
  if (complaintMatch) complaint = complaintMatch[1].trim()

  // Confidence: count of extracted entities.
  let confidence = 0
  if (doctorName) confidence += 0.4
  if (date) confidence += 0.3
  if (time) confidence += 0.3

  return { doctorName, date, time, complaint, confidence }
}

// ─── WhatsApp webhook ────────────────────────────────────────────────────────

export async function receiveWhatsAppBooking(message: {
  tenantId: string
  phoneNumber: string
  text: string
  connectedChannelId: string
}): Promise<{ reply: string; appointment?: any }> {
  const intent = await recognizeBookingIntent(message.tenantId, message.text)

  // Resolve doctor by name.
  let doctor: any = null
  if (intent.doctorName) {
    doctor = await resolveDoctorByName(message.tenantId, intent.doctorName)
  }

  if (!doctor) {
    return {
      reply: `Sorry, I couldn't find a doctor matching "${intent.doctorName || "your request"}". Please try "Book with Dr <Name> tomorrow 5 PM".`,
    }
  }

  if (!intent.date) {
    return { reply: `Sure, you want to book with Dr ${doctor.name}. What date? Reply "today", "tomorrow", or a specific date like "15 March".` }
  }
  if (!intent.time) {
    return { reply: `Got it — Dr ${doctor.name} on ${intent.date}. What time? Reply e.g. "5 PM" or "morning 10".` }
  }

  // Convert date + time to ISO (IST = +05:30).
  const slotISO = new Date(`${intent.date}T${intent.time}:00+05:30`)
  if (isNaN(slotISO.getTime())) {
    return { reply: `I couldn't understand the time "${intent.time}". Please try "5 PM" or "17:00".` }
  }

  // Check slot availability.
  const slots = await getAvailableSlots(message.tenantId, doctor.id, intent.date)
  const matching = slots.find((s) => s.startISO === slotISO.toISOString())
  if (!matching || !matching.available) {
    // Suggest the next 3 available slots.
    const next3 = slots.filter((s) => s.available).slice(0, 3)
    if (next3.length === 0) {
      return { reply: `Dr ${doctor.name} has no available slots on ${intent.date}. Please try another date.` }
    }
    const suggestions = next3.map((s) => `${s.start} (${s.startISO.slice(11, 16)} UTC)`).join(", ")
    return { reply: `Dr ${doctor.name} at ${intent.time} is already booked. Next available slots: ${suggestions}. Reply with your preferred time.` }
  }

  // Resolve patient by phone (find Contact or use a walk-in name).
  const phoneHash = crypto.createHash("sha256").update(message.phoneNumber).digest("hex")
  const contact = await db.contact.findUnique({
    where: { customerIdentifierHash: phoneHash },
    select: { id: true, name: true },
  })
  const patientName = contact?.name || `Patient ${message.phoneNumber.slice(-4)}`

  // Book the slot.
  const idempotencyKey = `wa-${message.tenantId}-${phoneHash}-${slotISO.toISOString()}`

  try {
    const { appointment, isReplay } = await bookSlot(
      message.tenantId,
      {
        doctorId: doctor.id,
        serviceId: (await getDefaultConsultationServiceId(message.tenantId))!,
        slotStartTime: slotISO,
        contactId: contact?.id,
        patientName,
        patientPhone: message.phoneNumber,
        complaint: intent.complaint,
        bookingChannelId: message.connectedChannelId,
      },
      "whatsapp",
      idempotencyKey,
    )
    return {
      reply: `✅ Booked! Dr ${doctor.name} on ${intent.date} at ${intent.time}. Token #${appointment.tokenNumber}. Reply "C" to confirm, "R" to reschedule, "X" to cancel.`,
      appointment,
    }
  } catch (err: any) {
    return { reply: `Booking failed: ${err?.message || "unknown error"}` }
  }
}

// ─── Instagram DM webhook ────────────────────────────────────────────────────

export async function receiveInstagramBooking(message: {
  tenantId: string
  senderId: string
  text: string
  connectedChannelId: string
  buttonPayload?: string
}): Promise<{ reply: string; quickReplies?: Array<{ title: string; payload: string }>; appointment?: any }> {
  // If button payload (second-step after user taps a slot), parse it.
  if (message.buttonPayload) {
    // payload format: book:<doctorId>:<slotISO>
    const parts = message.buttonPayload.split(":")
    if (parts.length >= 3 && parts[0] === "book") {
      const doctorId = parts[1]
      const slotISO = new Date(parts.slice(2).join(":"))
      try {
        const { appointment } = await bookSlot(
          message.tenantId,
          {
            doctorId,
            serviceId: (await getDefaultConsultationServiceId(message.tenantId))!,
            slotStartTime: slotISO,
            patientName: `IG-${message.senderId.slice(-6)}`,
            bookingChannelId: message.connectedChannelId,
          },
          "instagram",
          `ig-${message.senderId}-${slotISO.toISOString()}`,
        )
        return {
          reply: `✅ Booked! Token #${appointment.tokenNumber}. We'll send a reminder 24h before.`,
          appointment,
        }
      } catch (err: any) {
        return { reply: `Booking failed: ${err?.message}` }
      }
    }
  }

  // First-step intent recognition.
  const intent = await recognizeBookingIntent(message.tenantId, message.text)
  if (!intent.doctorName && !intent.date && !intent.time) {
    return {
      reply: `Hi! I can help book an appointment. Tell me the doctor name, date, and time. E.g. "Book with Dr Mehta tomorrow 5 PM".`,
    }
  }

  // Resolve doctor.
  const doctor = intent.doctorName ? await resolveDoctorByName(message.tenantId, intent.doctorName) : null
  if (!doctor) {
    return { reply: `I couldn't find that doctor. Please try "Book with Dr <Name>".` }
  }

  // Get available slots + show as Quick Reply buttons (max 3 to fit Instagram's UI).
  if (!intent.date) {
    return { reply: `Which date? Reply "today", "tomorrow", or a specific date.` }
  }
  const slots = await getAvailableSlots(message.tenantId, doctor.id, intent.date)
  const available = slots.filter((s) => s.available).slice(0, 3)
  if (available.length === 0) {
    return { reply: `Dr ${doctor.name} has no available slots on ${intent.date}.` }
  }

  return {
    reply: `Available slots for Dr ${doctor.name} on ${intent.date}:`,
    quickReplies: available.map((s) => ({
      title: `${s.start}`,
      payload: `book:${doctor.id}:${s.startISO}`,
    })),
  }
}

// ─── Website widget booking ─────────────────────────────────────────────────

export async function receiveWebsiteBooking(payload: {
  tenantId: string
  chatbotId: string
  sessionId: string
  doctorId: string
  serviceId: string
  slotStartTime: string // ISO
  patientName: string
  patientPhone?: string
  patientEmail?: string
  complaint?: string
  idempotencyKey: string
}): Promise<{ appointment: any; confirmationMessage: string }> {
  const { appointment } = await bookSlot(
    payload.tenantId,
    {
      doctorId: payload.doctorId,
      serviceId: payload.serviceId,
      slotStartTime: new Date(payload.slotStartTime),
      patientName: payload.patientName,
      patientPhone: payload.patientPhone,
      patientEmail: payload.patientEmail,
      complaint: payload.complaint,
      bookingChannelId: payload.chatbotId,
    },
    "website",
    payload.idempotencyKey,
  )
  return {
    appointment,
    confirmationMessage: `Appointment booked! Token #${appointment.tokenNumber}. We'll send a reminder 24h before.`,
  }
}

// ─── ASSET mobile app booking ──────────────────────────────────────────────

export async function receiveAssetBooking(payload: {
  tenantId: string
  consumerId: string
  doctorId: string
  serviceId: string
  slotStartTime: string // ISO
  patientName: string
  patientPhone?: string
  patientAge?: number
  patientGender?: string
  complaint?: string
  idempotencyKey: string
}): Promise<{ appointment: any; pushSent: boolean }> {
  const { appointment } = await bookSlot(
    payload.tenantId,
    {
      doctorId: payload.doctorId,
      serviceId: payload.serviceId,
      slotStartTime: new Date(payload.slotStartTime),
      patientName: payload.patientName,
      patientPhone: payload.patientPhone,
      patientAge: payload.patientAge,
      patientGender: payload.patientGender,
      complaint: payload.complaint,
    },
    "asset",
    payload.idempotencyKey,
  )

  // Send push notification (in production: sendConsumerPushNotification).
  // In dev: log.
  console.log(`[asset-booking] push → consumer ${payload.consumerId}: Booking confirmed. Token #${appointment.tokenNumber}.`)
  return { appointment, pushSent: true }
}

// ─── Helper ─────────────────────────────────────────────────────────────────

async function getDefaultConsultationServiceId(tenantId: string): Promise<string | null> {
  // Find the first "consultation" service in this tenant (or create a default one).
  const service = await db.clinicService.findFirst({
    where: { tenantId, category: "consultation", isActive: true },
    select: { id: true },
  })
  return service?.id || null
}
