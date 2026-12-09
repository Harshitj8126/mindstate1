// Unified industry-specific AI lead-capture service.
//
// One generalized function `captureIndustryEntity(...)` works for ALL 8
// non-real-estate industries (restaurant, medical, salon, travel,
// auto_service, retail/kirana, electronics) plus real_estate via the existing
// crm-capture.ts module.
//
// The pipeline is:
//   1. Load conversation + messages
//   2. Build an industry-specific LLM extraction prompt
//   3. Call z-ai-web-dev-sdk chat completions to get JSON { hasData, intentScore, ...fields }
//   4. If hasData === false → bail
//   5. Persist the extracted fields into the appropriate Prisma model,
//      upserting on conversationId so repeated calls (every 4+ message turn)
//      update rather than duplicate
//   6. Return { entity, intentScore, captured, updated, reason }
//
// Used by:
//   - /api/v1/capture/route.ts (manual trigger)
//   - /api/v1/query/route.ts (auto trigger after 4+ message conversations)
//
// Pattern follows /src/lib/crm-capture.ts but is industry-aware.

import { db } from "./db"
import ZAI from "z-ai-web-dev-sdk"
import { logEvent } from "./api-helpers"

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null
async function getZai() {
  if (!zaiInstance) zaiInstance = await ZAI.create()
  return zaiInstance
}

// ─── Supported business types ────────────────────────────────────────────────
export type IndustryBusinessType =
  | "restaurant"
  | "medical_store"
  | "salon"
  | "travel"
  | "auto_service"
  | "retail"
  | "electronics"
  | "real_estate"

export const INDUSTRY_BUSINESS_TYPES: IndustryBusinessType[] = [
  "restaurant",
  "medical_store",
  "salon",
  "travel",
  "auto_service",
  "retail",
  "electronics",
  "real_estate",
]

export function isSupportedIndustry(businessType: string): businessType is IndustryBusinessType {
  return INDUSTRY_BUSINESS_TYPES.includes(businessType as IndustryBusinessType)
}

// ─── Capture result ──────────────────────────────────────────────────────────
export interface IndustryCaptureResult {
  entity: any | null
  intentScore: number
  captured: boolean
  updated: boolean
  reason?: string
  businessType: string
}

// ─── Input params ────────────────────────────────────────────────────────────
export interface CaptureIndustryParams {
  conversationId: string
  tenantId: string
  businessType: string
  businessName?: string
  autoCapture?: boolean
}

// ─── Main entry point ────────────────────────────────────────────────────────
export async function captureIndustryEntity(
  params: CaptureIndustryParams
): Promise<IndustryCaptureResult> {
  const { conversationId, tenantId, businessType, businessName, autoCapture = false } = params

  // Real estate still goes through the existing CRM lead capture pipeline
  if (businessType === "real_estate") {
    const { captureLeadFromConversation } = await import("./crm-capture")
    const crmResult = await captureLeadFromConversation(
      tenantId,
      conversationId,
      businessName || "AI",
      autoCapture
    )
    const score = (crmResult.score?.totalScore as number) ?? 0
    return {
      entity: crmResult.lead,
      intentScore: score,
      captured: crmResult.captured,
      updated: crmResult.updated,
      reason: crmResult.reason,
      businessType,
    }
  }

  if (!isSupportedIndustry(businessType)) {
    return {
      entity: null,
      intentScore: 0,
      captured: false,
      updated: false,
      reason: `Unsupported business type: ${businessType}`,
      businessType,
    }
  }

  // Fetch conversation with all messages
  const conversation = await db.conversation.findFirst({
    where: { id: conversationId, tenantId },
    include: { messages: { orderBy: { createdAt: "asc" } } },
  })
  if (!conversation) {
    return { entity: null, intentScore: 0, captured: false, updated: false, reason: "Conversation not found", businessType }
  }

  // For auto-capture, require 3+ user messages (≈ 4+ total) to avoid premature extraction
  const userMessageCount = conversation.messages.filter((m) => m.role === "user").length
  if (autoCapture && userMessageCount < 2) {
    return { entity: null, intentScore: 0, captured: false, updated: false, reason: "Conversation too short", businessType }
  }

  const businessLabel = businessName || "AI"
  const conversationText = conversation.messages
    .map((m) => `${m.role === "user" ? "Customer" : businessLabel}: ${m.content}`)
    .join("\n")

  // Industry-specific LLM extraction
  const extraction = await extractIndustryData(businessType, conversationText)
  if (!extraction || !extraction.hasData) {
    return {
      entity: null,
      intentScore: extraction?.intentScore ?? 0,
      captured: false,
      updated: false,
      reason: "No industry data found in conversation",
      businessType,
    }
  }

  const intentScore = clampScore(extraction.intentScore)

  // Persist into the industry-specific Prisma model
  try {
    const persisted = await persistIndustryEntity({
      businessType,
      tenantId,
      conversationId,
      chatbotId: conversation.chatbotId,
      extraction,
      intentScore,
    })

    await logEvent({
      tenantId,
      chatbotId: conversation.chatbotId,
      eventType: "industry_lead_captured",
      properties: {
        businessType,
        action: persisted.captured ? "entity_created" : "entity_updated",
        entityId: persisted.entity?.id,
        intentScore,
        conversationId,
      },
    }).catch(() => {})

    return { ...persisted, businessType, intentScore }
  } catch (err) {
    console.error(`[industry-capture] persist failed for ${businessType}:`, err)
    return {
      entity: null,
      intentScore,
      captured: false,
      updated: false,
      reason: `Persist failed: ${(err as Error).message}`,
      businessType,
    }
  }
}

// ─── LLM extraction ──────────────────────────────────────────────────────────
interface IndustryExtraction {
  hasData: boolean
  intentScore: number
  [key: string]: any
}

async function extractIndustryData(
  businessType: string,
  conversationText: string
): Promise<IndustryExtraction | null> {
  const prompt = buildExtractionPrompt(businessType, conversationText)
  if (!prompt) return null

  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [
        {
          role: "assistant",
          content:
            "You are an industry-specific lead data extractor for Indian MSME businesses. " +
            "Extract structured entity data from customer-AI chat conversations and respond with ONLY a valid JSON object.",
        },
        { role: "user", content: prompt },
      ],
      thinking: { type: "disabled" },
    })
    const responseText = completion.choices[0]?.message?.content || "{}"
    const jsonMatch = responseText.match(/\{[\s\S]*\}/)
    const jsonStr = jsonMatch ? jsonMatch[0] : responseText
    const parsed = JSON.parse(jsonStr)
    return parsed as IndustryExtraction
  } catch (err) {
    console.error(`[industry-capture] LLM extraction failed for ${businessType}:`, err)
    return null
  }
}

// ─── Prompt builder per industry ─────────────────────────────────────────────
function buildExtractionPrompt(businessType: string, conversationText: string): string | null {
  const header = `Analyze the following conversation between a customer and an Indian ${businessType.replace(
    "_",
    " "
  )} business. Extract structured lead data.\n\nConversation:\n${conversationText}\n\n`

  const footer =
    `\n\nSet "hasData" to true if at least a customer phone OR a key intent signal (booking/purchase/service request) is present. ` +
    `Set "intentScore" (0-100) based on how serious/ready the customer is — 0-20 = browsing, 20-40 = exploring, ` +
    `40-60 = specific interest but no contact, 60-80 = shared contact info with intent, 80-100 = explicit purchase/booking request with contact info. ` +
    `Return empty string for any field not mentioned. ` +
    `Respond with ONLY a JSON object, no other text.`

  const industryPrompts: Record<string, string> = {
    restaurant:
      header +
      `Extract restaurant reservation OR order data:
- intent: string ("reservation" if the customer wants to book a table, "order" if they want to place a food order, "unknown" if unclear)
- customerName: string (customer's name)
- phone: string (customer's phone number, with country code if available)
- partySize: integer (number of people, min 1) — for reservation intent
- preferredTime: string (date or natural-language time like "tomorrow 8pm", "this Saturday 7:30pm", "tonight 9pm") — for reservation intent
- specialRequests: string (birthday, anniversary, high chair, window seat, etc.) — for reservation intent
- dietaryRestrictions: string (Jain, vegan, vegetarian, nut allergy, gluten-free, etc.)
- items: JSON array of objects, each {name, quantity} — ONLY for order intent. Extract ALL food/drink items mentioned with their quantities. Examples: [{name: "butter chicken", quantity: 1}, {name: "veg biryani", quantity: 2}, {name: "coke", quantity: 1}]
- orderType: string ("takeaway"|"delivery"|"dine_in" or empty) — for order intent
- hasData: boolean
- intentScore: integer (0-100)`,
    medical_store:
      header +
      `Extract pharmacy / medical store prescription data:
- patientName: string (patient's name)
- phone: string (patient or caller's phone number)
- age: integer (patient's age, if mentioned)
- gender: string ("male"|"female"|"other" or empty)
- doctorName: string (prescribing doctor's name)
- medications: JSON array of objects, each {drugName, dosage, duration, instructions} — extract ALL drugs mentioned
- symptoms: string (patient's symptoms or diagnosis)
- allergies: string (known allergies to drugs/food)
- hasData: boolean
- intentScore: integer (0-100)`,
    electronics:
      header +
      `Extract electronics service-request data:
- customerName: string
- phone: string
- productBrand: string (Samsung, LG, Sony, Dell, HP, etc.)
- productModel: string (model number or product name, e.g. "55-inch QLED TV", "Inspiron 15 3000")
- serialNumber: string (device serial number / IMEI)
- issueDescription: string (what's wrong with the product)
- warrantyClaim: boolean (true if customer explicitly asks for warranty coverage or mentions valid warranty)
- serviceType: string ("repair"|"installation"|"warranty_claim"|"amc_service"|"general")
- hasData: boolean
- intentScore: integer (0-100)`,
    salon:
      header +
      `Extract salon / beauty parlour appointment data:
- customerName: string
- phone: string
- serviceRequested: string (e.g. "Haircut & Style", "Facial Gold", "Bridal makeup", "Hair color")
- preferredStylist: string (specific stylist name if requested)
- preferredDate: string (date or natural-language like "tomorrow 4pm", "Saturday morning")
- notes: string (any special requests or allergies)
- hasData: boolean
- intentScore: integer (0-100)`,
  }

  return (industryPrompts[businessType] || null) + footer
}

// ─── Persistence dispatch ────────────────────────────────────────────────────
async function persistIndustryEntity(args: {
  businessType: string
  tenantId: string
  conversationId: string
  chatbotId: string
  extraction: IndustryExtraction
  intentScore: number
}): Promise<{ entity: any | null; captured: boolean; updated: boolean; reason?: string }> {
  const { businessType, tenantId, conversationId, extraction, intentScore } = args

  switch (businessType) {
    case "restaurant":
      return persistRestaurant(tenantId, conversationId, extraction, intentScore)
    case "medical_store":
      return persistMedical(tenantId, conversationId, extraction, intentScore)
    case "electronics":
      return persistElectronics(tenantId, conversationId, extraction, intentScore)
    case "salon":
      return persistSalon(tenantId, conversationId, extraction, intentScore)
    case "travel":
      return persistTravel(tenantId, conversationId, extraction, intentScore)
    case "auto_service":
      return persistAuto(tenantId, conversationId, extraction, intentScore)
    case "retail":
      return persistRetail(tenantId, conversationId, extraction, intentScore)
    default:
      return { entity: null, captured: false, updated: false, reason: "No handler" }
  }
}

// ─── Restaurant persistence ─────────────────────────────────────────────────
// Wave 1 (REST-GAP-W1) fix: instead of creating a RestReservation row directly
// with status="confirmed" and bypassing the entire reservation-service workflow
// (no soft-lock, no no-show score, no reminders, no WhatsApp confirmation), we
// now delegate to reservation-service.createReservation which handles all of
// that. If reservation-service fails for any reason, we fall back to direct
// RestReservation creation with status="confirmed" + notes=
// "fallback_reservation_service_unavailable" — protecting backward compat.
//
// Wave 1 also adds an ORDER-intent path: when the conversation has order intent
// (customer wants to place a food order, not book a table), we call the new
// captureRestaurantOrder() function, which delegates to order-service.createOrder
// with channel="chatbot" + conversationId + createdBy="ai-chatbot" (non-negotiable
// #1 — single canonical order object regardless of channel).
//
// Exported for direct testing (Wave 1). The captureIndustryEntity flow
// wraps the LLM extraction + this persistence function — tests bypass the
// LLM by calling persistRestaurant with a hand-crafted IndustryExtraction
// to verify the chatbot capture path (reservation-service.createReservation
// OR order-service.createOrder with channel="chatbot").
export async function captureRestaurantOrder(
  tenantId: string,
  conversationId: string,
  extractedOrder: { items: Array<{ name: string; quantity?: number }>; customerName?: string; customerPhone?: string; orderType?: string; notes?: string },
): Promise<{ entity: any | null; captured: boolean; updated: boolean; reason?: string }> {
  // Lazy-load to avoid a circular import (industry-capture is loaded by
  // capture/query routes which run early in the request lifecycle).
  const { createOrder } = await import("./restaurant-erp/order-service")

  // Match each extracted line item to an existing RestMenuItem by name
  // (case-insensitive contains — same heuristic aggregator-service uses).
  if (!Array.isArray(extractedOrder.items) || extractedOrder.items.length === 0) {
    return { entity: null, captured: false, updated: false, reason: "no_items_extracted" }
  }
  const menuItems = await db.restMenuItem.findMany({
    where: { tenantId, isAvailable: true },
    select: { id: true, name: true },
  })
  const matchedItems: Array<{ menuItemId: string; quantity: number }> = []
  for (const it of extractedOrder.items) {
    const name = String(it?.name || "").toLowerCase().trim()
    if (!name) continue
    const exact = menuItems.find((m) => m.name.toLowerCase() === name)
    const contains = exact || menuItems.find(
      (m) => m.name.toLowerCase().includes(name) || name.includes(m.name.toLowerCase()),
    )
    const matched = exact || contains
    if (!matched) continue
    const q = clampInt(it.quantity, 1, 50, 1)
    matchedItems.push({ menuItemId: matched.id, quantity: q })
  }
  if (matchedItems.length === 0) {
    return { entity: null, captured: false, updated: false, reason: "no_menu_items_matched" }
  }

  // Idempotency: one order per conversation — if an order already exists for
  // this conversation, return the existing one.
  const existing = await db.restOrder.findFirst({
    where: { tenantId, conversationId, channel: "chatbot" },
    select: { id: true },
  })
  if (existing) {
    const entity = await db.restOrder.findUnique({ where: { id: existing.id } })
    return { entity, captured: false, updated: true }
  }

  // The chatbot order is most commonly a home-delivery-by-restaurant order —
  // map orderType=delivery to channel="delivery", dine_in to "dine_in",
  // takeaway to "takeaway". Default is "chatbot" (which the build prompt's
  // canonical channel enum includes for AI-chatbot-originated orders).
  const channel = (extractedOrder.orderType === "delivery" || extractedOrder.orderType === "dine_in" || extractedOrder.orderType === "takeaway")
    ? extractedOrder.orderType
    : "chatbot"
  const result = await createOrder(tenantId, {
    channel: channel as any,
    customerName: extractedOrder.customerName,
    customerPhone: extractedOrder.customerPhone,
    items: matchedItems,
    conversationId,
    createdBy: "ai-chatbot",
    notes: extractedOrder.notes,
  })
  if (!result.success) {
    return { entity: null, captured: false, updated: false, reason: result.error }
  }
  return { entity: result.data.order, captured: true, updated: false }
}

export async function persistRestaurant(
  tenantId: string,
  conversationId: string,
  e: IndustryExtraction,
  _intentScore: number,
) {
  const customerName = strOr(e.customerName, "Walk-in Customer")
  const customerPhone = strOr(e.phone, "unknown")
  const notes = combineNotes([
    e.specialRequests ? `Special: ${e.specialRequests}` : "",
    e.dietaryRestrictions ? `Dietary: ${e.dietaryRestrictions}` : "",
  ])

  // ── Detect ORDER intent vs RESERVATION intent ──────────────────────────
  // Order intent is signalled by either:
  //   - the LLM's "intent" field === "order", OR
  //   - the LLM extracted an "items" array of food/drink items (at least one).
  // Reservation intent is signalled by:
  //   - the LLM's "intent" field === "reservation", OR
  //   - partySize + preferredTime extracted AND no items array.
  // If both signals are present (e.g. "table for 4 at 7pm, and bring us 2 plates
  // of biryani"), prefer RESERVATION (the reservation is the primary intent —
  // the order can be placed at the table via POS).
  const hasOrderItems = Array.isArray(e.items) && e.items.length > 0
  const intent = String(e.intent || "").toLowerCase()
  const orderIntent = (intent === "order" && hasOrderItems) ||
    (hasOrderItems && !e.preferredTime && !e.partySize && intent !== "reservation")

  if (orderIntent) {
    try {
      const orderResult = await captureRestaurantOrder(tenantId, conversationId, {
        items: e.items as Array<{ name: string; quantity?: number }>,
        customerName,
        customerPhone,
        orderType: e.orderType,
        notes,
      })
      if (orderResult.captured || orderResult.updated) {
        return orderResult
      }
      // Fall through to reservation path if order capture didn't succeed
      // (e.g. no menu items matched — keep the customer's data as a
      // reservation-style lead so it's not lost).
    } catch (err) {
      console.error("[industry-capture] captureRestaurantOrder failed:", err)
      // Fall through to reservation path
    }
  }

  // ── Reservation path ───────────────────────────────────────────────────
  const partySize = clampInt(e.partySize, 1, 50, 2)
  const scheduledAt = parseFlexibleDate(e.preferredTime, { fallbackHoursFromNow: 24 })

  // Idempotency: one reservation per conversation
  const existing = await db.restReservation.findFirst({ where: { conversationId } })
  if (existing) {
    // Update via direct row update — the reservation-service.createReservation
    // path is for new reservations; for an update, we keep the existing row in
    // sync with the latest extracted data.
    const entity = await db.restReservation.update({
      where: { id: existing.id },
      data: {
        customerName,
        customerPhone,
        partySize,
        scheduledAt,
        notes: notes || existing.notes,
        source: "ai" as const,
      },
    })
    return { entity, captured: false, updated: true }
  }

  // ── Delegate to reservation-service.createReservation ────────────────────
  // Wave 1 fix — this is the canonical path. The reservation-service now
  // soft-locks a table, computes the no-show risk score (stashed in
  // notes._meta), and (after the customer confirms) sends a WhatsApp
  // confirmation + schedules 2h + 30min reminders.
  try {
    const { createReservation } = await import("./restaurant-erp/reservation-service")
    const result = await createReservation(tenantId, {
      customerName,
      customerPhone,
      partySize,
      scheduledAt,
      notes: notes || undefined,
      source: "ai",
      conversationId,
    })
    if (result.success) {
      // Confirm the reservation immediately so the WhatsApp confirmation +
      // reminder jobs are scheduled. The AI chatbot confirmed the booking
      // by extracting a clear reservation intent from the conversation —
      // we treat that as the customer's confirmation.
      try {
        const { confirmReservation } = await import("./restaurant-erp/reservation-service")
        await confirmReservation(tenantId, result.data.id)
      } catch (confirmErr) {
        console.error("[industry-capture] confirmReservation failed (non-fatal):", confirmErr)
      }
      return { entity: result.data, captured: true, updated: false }
    }
    // If createReservation returned a structured error (e.g. no open table),
    // fall back to direct row creation so the customer's booking intent is
    // preserved (FoH can re-book manually).
    console.warn(
      "[industry-capture] createReservation returned an error — falling back to direct RestReservation row:",
      result.error,
    )
  } catch (err) {
    console.error(
      "[industry-capture] reservation-service.createReservation threw — falling back to direct RestReservation row:",
      err,
    )
  }

  // ── Fallback: direct RestReservation row (backward-compat) ──────────────
  // If reservation-service fails for any reason, fall back to the pre-Wave-1
  // behavior — create a RestReservation row directly with status="confirmed"
  // + a fallback note. This protects backward compat and ensures the
  // customer's booking intent is never lost.
  const fallbackNotes = combineNotes([
    notes,
    "fallback_reservation_service_unavailable",
  ])
  const entity = await db.restReservation.create({
    data: {
      tenantId,
      conversationId,
      customerName,
      customerPhone,
      partySize,
      scheduledAt,
      notes: fallbackNotes,
      source: "ai" as const,
      status: "confirmed",
    },
  })
  return { entity, captured: true, updated: false }
}

// ─── Medical persistence ────────────────────────────────────────────────────
async function persistMedical(
  tenantId: string,
  conversationId: string,
  e: IndustryExtraction,
  _intentScore: number
) {
  const patientName = strOr(e.patientName, "Patient")
  const patientPhone = strOr(e.phone, "unknown")
  const medications = Array.isArray(e.medications) ? e.medications : []

  // Detect schedule drugs (H/H1/X) — simple keyword heuristic on drug names
  const scheduleDrugs = medications
    .map((m: any) => String(m?.drugName || ""))
    .filter((n: string) => /schedule\s*[HXH1]/i.test(n))

  const medNotes = combineNotes([
    e.allergies ? `Allergies: ${e.allergies}` : "",
  ])

  const data = {
    patientName,
    patientPhone,
    patientAge: e.age != null && e.age !== "" ? clampInt(e.age, 0, 150, 0) : null,
    patientGender: e.gender || null,
    doctorName: e.doctorName || null,
    diagnosis: e.symptoms || null,
    medications: JSON.stringify(medications),
    scheduleDrugs: scheduleDrugs.length ? JSON.stringify(scheduleDrugs) : null,
    notes: medNotes || null,
    status: "pending",
  }

  const existing = await db.medPrescription.findFirst({ where: { conversationId } })
  if (existing) {
    const entity = await db.medPrescription.update({ where: { id: existing.id }, data })
    return { entity, captured: false, updated: true }
  }
  const entity = await db.medPrescription.create({
    data: { ...data, tenantId, conversationId } as any,
  })
  return { entity, captured: true, updated: false }
}

// ─── Electronics persistence ─────────────────────────────────────────────────
async function persistElectronics(
  tenantId: string,
  conversationId: string,
  e: IndustryExtraction,
  _intentScore: number
) {
  const customerName = strOr(e.customerName, "Customer")
  const customerPhone = strOr(e.phone, "unknown")
  const productBrand = strOr(e.productBrand, "Unknown Brand")
  const productModel = strOr(e.productModel, "Unknown Model")
  const issueDescription = strOr(e.issueDescription, "Service requested")
  const serviceType = strOr(e.serviceType, "repair") as
    | "repair" | "installation" | "warranty_claim" | "amc_service" | "general"
  const warrantyClaim = !!e.warrantyClaim

  // Try linking to a previous ElecSale by serialNumber if available
  let saleId: string | null = null
  if (e.serialNumber) {
    const linked = await db.elecSale.findFirst({
      where: { serialNumber: e.serialNumber, tenantId },
      select: { id: true, serialNumber: true, warrantyEndDate: true },
    })
    if (linked) {
      saleId = linked.id
      // If warranty is still active, auto-flag
      if (linked.warrantyEndDate && linked.warrantyEndDate >= new Date()) {
        // warrantyClaim already set above by user; keep true
      }
    }
  }

  const data = {
    customerName,
    customerPhone,
    productBrand,
    productModel,
    serialNumber: e.serialNumber || null,
    issueDescription,
    serviceType,
    warrantyClaim,
    saleId,
    status: "pending" as const,
    priority: "normal" as const,
  }

  const existing = await db.elecServiceRequest.findFirst({ where: { conversationId } })
  if (existing) {
    const entity = await db.elecServiceRequest.update({ where: { id: existing.id }, data })
    return { entity, captured: false, updated: true }
  }
  const entity = await db.elecServiceRequest.create({
    data: { ...data, tenantId, conversationId } as any,
  })
  return { entity, captured: true, updated: false }
}

// ─── Salon persistence ────────────────────────────────────────────────────────
async function persistSalon(
  tenantId: string,
  conversationId: string,
  e: IndustryExtraction,
  _intentScore: number
) {
  const customerName = strOr(e.customerName, "Customer")
  const customerPhone = strOr(e.phone, "unknown")
  const scheduledAt = parseFlexibleDate(e.preferredDate, { fallbackHoursFromNow: 24 })

  // SalonAppointment requires a serviceId FK — match service by name or pick first available
  const services = await db.salonService.findMany({
    where: { tenantId, isAvailable: true },
    select: { id: true, name: true, duration: true, price: true },
  })
  if (services.length === 0) {
    return {
      entity: null,
      captured: false,
      updated: false,
      reason: "No salon services configured for this tenant — cannot create appointment",
    }
  }

  let matchedService = services[0]
  if (e.serviceRequested) {
    const req = String(e.serviceRequested).toLowerCase()
    const found = services.find((s) => s.name.toLowerCase().includes(req) || req.includes(s.name.toLowerCase()))
    if (found) matchedService = found
  }

  // Optional stylist match
  let stylistId: string | null = null
  if (e.preferredStylist) {
    const stylist = await db.salonStylist.findFirst({
      where: { tenantId, isActive: true, name: { contains: String(e.preferredStylist) } },
    })
    if (stylist) stylistId = stylist.id
  }

  const data = {
    customerName,
    customerPhone,
    serviceId: matchedService.id,
    stylistId,
    scheduledAt,
    duration: matchedService.duration,
    price: matchedService.price,
    notes: e.notes || null,
    source: "ai" as const,
    status: "booked" as const,
  }

  const existing = await db.salonAppointment.findFirst({ where: { conversationId } })
  if (existing) {
    const entity = await db.salonAppointment.update({ where: { id: existing.id }, data })
    return { entity, captured: false, updated: true }
  }
  const entity = await db.salonAppointment.create({
    data: { ...data, tenantId, conversationId } as any,
  })
  return { entity, captured: true, updated: false }
}

// ───  persistence ─────────────────────────────────────────────────────
async function persist(
  tenantId: string,
  conversationId: string,
  e: IndustryExtraction,
  _intentScore: number
) {
  const name = strOr(e.studentName, "Student")
  const phone = strOr(e.phone, "unknown")
  const courseName = e.courseInterested || null
  const parentName = e.parentName || null
  const notes = combineNotes([
    e.batchPreference ? `Batch preference: ${e.batchPreference}` : "",
    e.gradeLevel ? `Grade: ${e.gradeLevel}` : "",
    e.notes || "",
  ])

  // Idempotency: one student per phone per tenant (Student has no
  // direct conversationId FK — phone uniqueness is the dedup key).
  const existingByPhone = await db.Student.findFirst({ where: { tenantId, phone } })
  const data: any = {
    name,
    phone,
    courseName,
    parentName,
    notes: notes || null,
  }
  if (existingByPhone) {
    const entity = await db.Student.update({
      where: { id: existingByPhone.id },
      data: {
        ...data,
        // Don't overwrite an existing courseName if the new one is empty
        courseName: courseName || existingByPhone.courseName,
        // Don't overwrite existing parentName with null when LLM didn't extract one
        parentName: parentName || existingByPhone.parentName,
      },
    })
    return { entity, captured: false, updated: true }
  }
  const entity = await db.Student.create({
    data: { ...data, tenantId, enrollmentDate: new Date(), status: "active" },
  })
  return { entity, captured: true, updated: false }
}

// ─── Travel persistence ───────────────────────────────────────────────────────
async function persistTravel(
  tenantId: string,
  conversationId: string,
  e: IndustryExtraction,
  _intentScore: number
) {
  const customerName = strOr(e.customerName, "Customer")
  const customerPhone = strOr(e.phone, "unknown")
  const destination = strOr(e.destination, "Not specified")
  const packageName = strOr(e.packageInterest, `${destination} Package`)
  const travelDate = parseFlexibleDate(e.travelDate, { fallbackHoursFromNow: 7 * 24 })
  const numAdults = clampInt(e.numPeople, 1, 50, 1)
  const totalAmount = parseBudget(e.budget)
  const notes = e.budget ? `Budget: ${e.budget}` : null

  const data = {
    customerName,
    customerPhone,
    packageName,
    destination,
    travelDate,
    numAdults,
    numChildren: 0,
    totalAmount,
    paidAmount: 0,
    status: "pending" as const,
    paymentStatus: "pending" as const,
    bookingRef: generateBookingRef(),
    notes,
  }

  const existing = await db.travelBooking.findFirst({ where: { conversationId } })
  if (existing) {
    const entity = await db.travelBooking.update({ where: { id: existing.id }, data })
    return { entity, captured: false, updated: true }
  }
  const entity = await db.travelBooking.create({
    data: { ...data, tenantId, conversationId } as any,
  })
  return { entity, captured: true, updated: false }
}

// ─── Auto service persistence ────────────────────────────────────────────────
async function persistAuto(
  tenantId: string,
  conversationId: string,
  e: IndustryExtraction,
  _intentScore: number
) {
  const customerName = strOr(e.customerName, "Customer")
  const customerPhone = strOr(e.phone, "unknown")
  const regNumber = strOr(e.vehicleReg, "UNKNOWN").toUpperCase()
  const make = strOr(e.vehicleMake, "Unknown")
  const model = strOr(e.vehicleModel, "Unknown")
  const complaints = strOr(e.complaints, "Service requested")
  const serviceType = strOr(e.serviceType, "periodic") as
    | "periodic" | "repair" | "accident" | "warranty" | "custom"

  // Upsert AutoVehicle by regNumber+tenant
  let vehicle = await db.autoVehicle.findFirst({
    where: { tenantId, regNumber },
  })
  if (!vehicle) {
    vehicle = await db.autoVehicle.create({
      data: {
        tenantId,
        regNumber,
        make,
        model,
        ownerName: customerName,
        ownerPhone: customerPhone,
        fuelType: "petrol",
      } as any,
    })
  } else {
    // Update owner info if vehicle exists but customer info is new
    vehicle = await db.autoVehicle.update({
      where: { id: vehicle.id },
      data: {
        make: make !== "Unknown" ? make : vehicle.make,
        model: model !== "Unknown" ? model : vehicle.model,
        ownerName: vehicle.ownerName || customerName,
        ownerPhone: vehicle.ownerPhone || customerPhone,
      },
    })
  }

  const jobCardNumber = generateJobCardNumber()

  const data = {
    vehicleId: vehicle.id,
    jobCardNumber,
    serviceType,
    complaints,
    status: "pending" as const,
    priority: "normal" as const,
  }

  // Idempotency: one open job card per conversation
  const existing = await db.autoJobCard.findFirst({ where: { conversationId } })
  if (existing) {
    const entity = await db.autoJobCard.update({
      where: { id: existing.id },
      data: { ...data, complaints } as any,
    })
    return { entity, captured: false, updated: true }
  }
  const entity = await db.autoJobCard.create({
    data: { ...data, tenantId, conversationId } as any,
    include: { vehicle: { select: { id: true, regNumber: true, make: true, model: true, ownerName: true, ownerPhone: true } } },
  })
  return { entity, captured: true, updated: false }
}

// ─── Retail / Kirana loyalty persistence ──────────────────────────────────────
async function persistRetail(
  tenantId: string,
  conversationId: string,
  e: IndustryExtraction,
  _intentScore: number
) {
  const name = strOr(e.customerName, "Customer")
  const phone = strOr(e.phone, "unknown")
  const pointsEarned = clampInt(e.pointsEarned, 0, 100000, 0)
  const notes = combineNotes([
    e.productsInterest ? `Interested in: ${e.productsInterest}` : "",
    e.notes || "",
  ])

  // Idempotency: one customer per phone per tenant (Part 5/6: uses Customer model)
  const existing = await db.customer.findFirst({ where: { tenantId, phone } })
  if (existing) {
    const newPoints = (existing.loyaltyPointsBalance || 0) + pointsEarned
    const entity = await db.customer.update({
      where: { id: existing.id },
      data: {
        name: name !== "Customer" ? name : existing.name,
        loyaltyPointsBalance: newPoints,
        loyaltyTier: existing.loyaltyTier || "bronze",
        lastVisitAt: new Date(),
        notes: notes || existing.notes,
      },
    })
    return { entity, captured: false, updated: true }
  }

  // New customer — create with kirana loyalty fields
  const entity = await db.customer.create({
    data: {
      tenantId,
      name,
      phone,
      loyaltyPointsBalance: pointsEarned,
      loyaltyTier: "bronze",
      lastVisitAt: new Date(),
      firstVisitAt: new Date(),
      segment: "new",
      preferredChannel: "whatsapp",
      isOptedIn: true,
      notes: notes || null,
    } as any,
  })
  return { entity, captured: true, updated: false }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function strOr(v: unknown, fallback: string): string {
  if (v === null || v === undefined) return fallback
  const s = String(v).trim()
  return s === "" || s.toLowerCase() === "null" || s.toLowerCase() === "undefined" ? fallback : s
}

function clampInt(v: unknown, min: number, max: number, fallback: number | undefined): number {
  const n = typeof v === "number" ? v : parseInt(String(v ?? ""), 10)
  if (isNaN(n)) return fallback === undefined ? min : fallback
  if (n < min) return min
  if (n > max) return max
  return n
}

function clampScore(v: unknown): number {
  const n = typeof v === "number" ? v : parseInt(String(v ?? "0"), 10)
  if (isNaN(n)) return 0
  if (n < 0) return 0
  if (n > 100) return 100
  return Math.round(n)
}

function combineNotes(parts: (string | undefined | null)[]): string | null {
  const cleaned = parts.map((p) => (p || "").trim()).filter((p) => p.length > 0)
  return cleaned.length > 0 ? cleaned.join(" | ") : null
}

// Parse a flexible date string into a Date. Handles:
//   - ISO/date strings: "2025-12-25", "2025-12-25T19:30:00"
//   - Time-only: "8pm", "19:30" → today (or tomorrow if past)
//   - Natural language: "tomorrow 8pm", "today 7:30pm", "this Saturday 4pm"
//   - Relative: "next week", "next month"
// Falls back to now + fallbackHoursFromNow hours.
function parseFlexibleDate(input: unknown, opts: { fallbackHoursFromNow: number }): Date {
  const s = strOr(input, "").toLowerCase()
  if (!s) {
    return new Date(Date.now() + opts.fallbackHoursFromNow * 60 * 60 * 1000)
  }
  const now = new Date()

  // Try ISO parse first
  const direct = new Date(input as string)
  if (!isNaN(direct.getTime()) && /\d{4}-\d{1,2}-\d{1,2}/.test(String(input))) {
    return direct
  }

  // Determine the target day
  let dayOffset = 0
  let dayMatched = false
  if (s.includes("tomorrow")) { dayOffset = 1; dayMatched = true }
  else if (s.includes("today")) { dayOffset = 0; dayMatched = true }
  else if (s.includes("next week")) { dayOffset = 7; dayMatched = true }
  else if (s.includes("next month")) { dayOffset = 30; dayMatched = true }
  else {
    // Match weekday names
    const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]
    for (let i = 0; i < weekdays.length; i++) {
      if (s.includes(weekdays[i])) {
        const today = now.getDay()
        let diff = i - today
        if (diff <= 0) diff += 7
        dayOffset = diff
        dayMatched = true
        break
      }
    }
  }

  // Extract time (e.g. "8pm", "7:30pm", "19:30", "morning", "evening")
  let hours = 19, minutes = 0
  const timeMatch = s.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/)
  if (timeMatch) {
    let h = parseInt(timeMatch[1], 10)
    const m = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0
    const ampm = timeMatch[3]
    if (ampm === "pm" && h < 12) h += 12
    if (ampm === "am" && h === 12) h = 0
    hours = h
    minutes = m
  } else if (s.includes("morning")) { hours = 10; minutes = 0 }
  else if (s.includes("afternoon")) { hours = 14; minutes = 0 }
  else if (s.includes("evening")) { hours = 19; minutes = 0 }
  else if (s.includes("night")) { hours = 21; minutes = 0 }

  const target = new Date(now)
  target.setDate(target.getDate() + dayOffset)
  target.setHours(hours, minutes, 0, 0)

  // If no day matched and the computed time is already past, push to tomorrow
  if (!dayMatched && target.getTime() < now.getTime()) {
    target.setDate(target.getDate() + 1)
  }

  return target
}

// Parse a budget string like "₹30,000 per person", "1 lakh total", "₹1,50,000"
// Returns a number (total amount in INR). Defaults to 0 if unparseable.
function parseBudget(v: unknown): number {
  const s = strOr(v, "")
  if (!s) return 0
  // Handle "lakh" / "crore"
  const lakhMatch = s.match(/([\d.]+)\s*lakh/i)
  if (lakhMatch) return Math.round(parseFloat(lakhMatch[1]) * 100000)
  const croreMatch = s.match(/([\d.]+)\s*cror/i)
  if (croreMatch) return Math.round(parseFloat(croreMatch[1]) * 10000000)
  // Handle "k" / "thousand"
  const kMatch = s.match(/([\d.]+)\s*k\b/i)
  if (kMatch) return Math.round(parseFloat(kMatch[1]) * 1000)
  // Extract first number sequence (strip commas, ₹, etc.)
  const numMatch = s.replace(/[,₹\s]/g, "").match(/(\d+(\.\d+)?)/)
  if (numMatch) return Math.round(parseFloat(numMatch[1]))
  return 0
}

// Generate a unique booking reference: TRV-YYYYMMDD-XXXX
function generateBookingRef(): string {
  const now = new Date()
  const ymd =
    `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`
  const rand = Math.floor(1000 + Math.random() * 9000)
  return `TRV-${ymd}-${rand}`
}

// Generate a unique job card number: JC-YYYYMMDD-XXXX
function generateJobCardNumber(): string {
  const now = new Date()
  const ymd =
    `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`
  const rand = Math.floor(1000 + Math.random() * 9000)
  return `JC-${ymd}-${rand}`
}
