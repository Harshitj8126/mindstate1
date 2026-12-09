// voice-booking-service.ts — Phase 2: Voice service booking via Z.AI ASR.
//
// Uses the Z.AI SDK's chat completion API to parse natural language
// booking requests (from ASR output) into structured booking data.

import ZAI from "z-ai-web-dev-sdk"
import { db } from "../db"

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null
async function getZai() { if (!zaiInstance) zaiInstance = await ZAI.create(); return zaiInstance }

export interface ParsedBooking {
  vehicleReg?: string
  ownerName?: string
  ownerPhone?: string
  serviceType?: string
  scheduledDate?: string
  scheduledSlot?: string
  confidence: number
}

// Parse a natural-language booking request into structured data
export async function parseBookingFromText(tenantId: string, text: string): Promise<ParsedBooking> {
  const systemPrompt = `You are a booking parser for an Indian auto service center. Parse the customer's request into structured data.
Return JSON: { "vehicleReg": string|null, "ownerName": string|null, "ownerPhone": string|null, "serviceType": string|null (periodic|repair|accident|warranty|custom), "scheduledDate": string|null (ISO YYYY-MM-DD), "scheduledSlot": string|null (one of: 09:00-11:00, 11:00-13:00, 14:00-16:00, 16:00-18:00), "confidence": number 0-1 }
Handle Hinglish: "kal subah 10 baje" → tomorrow 09:00-11:00 slot.`

  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [{ role: "system", content: systemPrompt }, { role: "user", content: text }],
      temperature: 0.1,
    })
    const content = completion.choices?.[0]?.message?.content || "{}"
    const cleaned = content.replace(/```json/gi, "").replace(/```/g, "").trim()
    return JSON.parse(cleaned)
  } catch (err: any) {
    return { confidence: 0 }
  }
}

// Create a booking from parsed voice/text input
export async function createBookingFromParsed(tenantId: string, parsed: ParsedBooking): Promise<{ bookingId: string; status: string } | null> {
  // Find the vehicle by registration number
  let vehicle: any = null
  if (parsed.vehicleReg) {
    vehicle = await db.autoVehicle.findFirst({ where: { tenantId, regNumber: { contains: parsed.vehicleReg.toUpperCase().replace(/\s/g, "") } } })
  }
  if (!vehicle && parsed.ownerPhone) {
    vehicle = await db.autoVehicle.findFirst({ where: { tenantId, ownerPhone: { contains: parsed.ownerPhone } } })
  }
  if (!vehicle) return null

  const booking = await db.autoServiceBooking.create({
    data: {
      tenantId,
      vehicleId: vehicle.id,
      customerName: vehicle.ownerName,
      customerPhone: vehicle.ownerPhone,
      serviceType: parsed.serviceType || "periodic",
      scheduledDate: parsed.scheduledDate ? new Date(parsed.scheduledDate) : new Date(Date.now() + 86400000),
      scheduledSlot: parsed.scheduledSlot || "09:00-11:00",
      status: "booked",
    },
  })
  return { bookingId: booking.id, status: "booked" }
}

// Full pipeline: text → parse → create booking
export async function parseVoiceBooking(tenantId: string, text: string): Promise<{ parsed: ParsedBooking; booking: { bookingId: string; status: string } | null }> {
  const parsed = await parseBookingFromText(tenantId, text)
  if (parsed.confidence < 0.3) return { parsed, booking: null }
  const booking = await createBookingFromParsed(tenantId, parsed)
  return { parsed, booking }
}

// Generate a TTS confirmation message for a booking
export async function generateBookingConfirmation(tenantId: string, bookingId: string): Promise<string> {
  const booking = await db.autoServiceBooking.findUnique({ where: { id: bookingId }, include: { vehicle: { select: { make: true, model: true, regNumber: true } } } })
  if (!booking) return "Booking not found."
  const date = new Date(booking.scheduledDate).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })
  return `Your service booking is confirmed for ${booking.vehicle.make} ${booking.vehicle.model} ${booking.vehicle.regNumber} on ${date} during ${booking.scheduledSlot}. Please bring your vehicle 15 minutes before the scheduled time. Thank you!`
}
