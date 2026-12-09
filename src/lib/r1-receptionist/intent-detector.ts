// src/lib/r1-receptionist/intent-detector.ts
//
// R1 Receptionist — Phase 1A: detect the customer's intent via a single
// LLM call. Returns one of 8 intents + extracted entities (for Phase 2/3
// to consume).
//
// The intent-detector is the ONLY place where an LLM is used in R1's
// reactive flow. After intent detection, the conversation-manager routes
// to a deterministic handler (Phase 2/3/4 rule flows) OR ragQuery (for
// FAQ). This is the Ada "hybrid AI + Rules" pattern — LLM for intent
// classification, deterministic rules for the actual flow.
//
// If the conversation is already in an active flow (booking/order/
// waitlist), the detector returns the flow intent directly (no LLM call)
// — the flow handler will process the message as a continuation. This
// saves a token + makes the flow state machine more predictable.

import { simpleChat } from "@/lib/ai"
import type { IntentDetectionResult, R1Intent } from "./types"
import { getVerticalIntentExamples, getVerticalSystemContext } from "./vertical-configs"

const INTENT_SYSTEM_PROMPT = `You are an intent classifier for an AI receptionist on WhatsApp.
Classify the customer's message into exactly one of these intents:

- faq: A general question about the business (hours, location, services, prices, products, policies)
- booking: Wants to book/reschedule/cancel an appointment (salon/clinic/coaching). Includes "book", "appointment", "slot", "tomorrow 3pm", "schedule".
- order: Wants to order products (kirana/restaurant/pharmacy/electronics). Includes "I want", "I need", "send me", "do you have", "order", "2kg", "1 liter".
- waitlist: Asks about availability when full OR explicitly wants to join a waitlist. Includes "any slots", "waitlist", "fully booked", "waiting".
- status_check: Asks about an existing order or appointment status. Includes "where is my order", "track", "status", "my appointment".
- escalation: Explicitly asks for a human/manager/owner. Includes "human", "manager", "owner", "agent", "talk to someone", "real person".
- greeting: A simple greeting with no other intent. Includes "hi", "hello", "namaste", "hey".
- out_of_scope: Off-topic, competitor questions, or anything not in scope for this business.

Also extract entities if present:
- requestedDate: ISO date if mentioned, or "today"/"tomorrow"/"monday"/"next week" if relative
- requestedTime: "3pm", "15:00", "morning", "afternoon", "evening"
- requestedService: the service or product name ("haircut", "jeera rice", "consultation")
- requestedQuantity: a number
- requestedUnit: "kg", "liter", "piece", "box", "dozen"

Respond as JSON only, no prose:
{"intent": "<one of the 8>", "confidence": <0.0-1.0>, "reasoning": "<one sentence>", "extractedEntities": {...}}

If you're unsure between two intents, pick the one with higher confidence and explain in reasoning.`

export async function detectIntent(params: {
  tenantId: string
  message: string
  history: { role: string; content: string }[]
  businessType: string
  activeFlow: string | null
}): Promise<IntentDetectionResult> {
  // If we're already in an active flow, bias the detection toward continuing
  // that flow. E.g. if activeFlow = "booking" and the message is "yes" or
  // "3:30 PM", it's a booking continuation. The flow handler in Phase 2/3/4
  // will process the message using the flowData state.
  if (params.activeFlow) {
    return detectIntentInFlow(params)
  }

  const historyText = params.history
    .slice(-5)
    .map((m) => `${m.role}: ${m.content}`)
    .join("\n")

  // Phase 2 fix: inject per-vertical intent examples + system context into
  // the LLM prompt so it classifies intents accurately for each business type.
  // For example, "book a table for 4" should be classified as "booking" for a
  // restaurant, not "order". Without per-vertical examples, the LLM doesn't
  // know what the business does.
  const verticalContext = getVerticalSystemContext(params.businessType)
  const verticalExamples = getVerticalIntentExamples(params.businessType)
  const fullSystemPrompt = `${INTENT_SYSTEM_PROMPT}${verticalExamples}\n\nBusiness context: ${verticalContext}`

  const userPrompt = `Business type: ${params.businessType}
Customer message: ${params.message}
Recent conversation:
${historyText || "(no prior messages)"}

Classify the intent:`

  const raw = await simpleChat(fullSystemPrompt, userPrompt)

  try {
    // Extract the first JSON object from the response (the LLM sometimes
    // wraps it in markdown code fences even when we ask it not to).
    const jsonMatch = raw.match(/\{[\s\S]*\}/)
    if (!jsonMatch) {
      return {
        intent: "faq",
        confidence: 0.3,
        reasoning: `No JSON object found in LLM response: ${raw.slice(0, 100)}`,
      }
    }
    const parsed = JSON.parse(jsonMatch[0])
    const validIntents: R1Intent[] = [
      "faq",
      "booking",
      "order",
      "waitlist",
      "status_check",
      "escalation",
      "greeting",
      "out_of_scope",
    ]
    const intent = validIntents.includes(parsed.intent) ? parsed.intent : "faq"
    return {
      intent,
      confidence: typeof parsed.confidence === "number" ? parsed.confidence : 0.5,
      reasoning: parsed.reasoning || "",
      extractedEntities: parsed.extractedEntities,
    }
  } catch {
    // Fallback: treat as faq (the FAQ handler will run ragQuery and likely
    // fall through to escalation if confidence is low — Phase 1B wires that).
    return {
      intent: "faq",
      confidence: 0.3,
      reasoning: `Failed to parse LLM response: ${raw.slice(0, 100)}`,
    }
  }
}

// ─── In-flow intent detection (deterministic, no LLM call) ───────────────────
// If we're already in an active flow, the customer's message is either:
//   1. A continuation ("yes", "3:30 PM", "confirm") → return the flow intent
//   2. A cancellation ("cancel", "stop", "exit") → return the flow intent
//      with a __cancel__ marker so the flow handler can abort
async function detectIntentInFlow(params: {
  message: string
  activeFlow: string | null
}): Promise<IntentDetectionResult> {
  const cancelKeywords = [
    "cancel",
    "stop",
    "exit",
    "never mind",
    "give up",
    "abort",
  ]
  if (cancelKeywords.some((k) => params.message.toLowerCase().includes(k))) {
    return {
      intent: params.activeFlow as R1Intent, // "booking" / "order" / "waitlist"
      confidence: 0.9,
      reasoning: `Customer cancelled the ${params.activeFlow} flow`,
      extractedEntities: { requestedService: "__cancel__" },
    }
  }
  return {
    intent: params.activeFlow as R1Intent,
    confidence: 0.95,
    reasoning: `Continuing the active ${params.activeFlow} flow`,
  }
}
