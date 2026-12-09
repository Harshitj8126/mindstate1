// src/lib/r1-receptionist/types.ts
//
// R1 Receptionist — Phase 1A: shared types for the Conversation Manager.
//
// The R1 Receptionist is the AI front-desk employee. When a customer
// messages a business on WhatsApp, R1 is who they're talking to. R1
// detects the customer's intent (FAQ, booking, order, waitlist, status,
// escalation, greeting, out-of-scope) and routes to a handler. The
// handler returns a response (string OR RichResponse) + optional
// escalation metadata. The conversation-manager sends the response via
// WhatsApp and updates the ConversationState.
//
// Phase 1A wires the FAQ handler (calls the existing ragQuery) + stub
// handlers for booking/order/waitlist/status/escalation (return a
// "coming soon" message + escalate to the owner). Phase 2/3/4 replace
// the stubs with deterministic rule flows.

// ─── Intent labels ───────────────────────────────────────────────────────────
// Phase 1A supports these 8 intents. Phase 6 adds "refund" (for ASSET
// returns via WhatsApp). The intent-detector (LLM-based) classifies
// every customer message into one of these.
export type R1Intent =
  | "faq" // answer from knowledge base via ragQuery
  | "booking" // book an appointment (salon/clinic/coaching) — Phase 2
  | "order" // place an order (ASSET) — Phase 3
  | "waitlist" // join waitlist — Phase 4
  | "status_check" // check order/appointment status — Phase 3
  | "escalation" // customer explicitly asks for human
  | "greeting" // "hi", "hello" — return the welcome message
  | "out_of_scope" // competitor question, off-topic — polite refusal

export interface IntentDetectionResult {
  intent: R1Intent
  confidence: number // 0.0 - 1.0
  reasoning: string // LLM's explanation for the choice (for debugging)
  extractedEntities?: {
    // pre-extracted for Phase 2/3 (don't parse again later)
    requestedDate?: string // ISO date or "tomorrow", "today", "monday"
    requestedTime?: string // "3pm", "15:00", "afternoon"
    requestedService?: string // "haircut", "consultation", "jeera rice"
    requestedQuantity?: number
    requestedUnit?: string // "kg", "liter", "piece"
  }
}

export interface ResolvedCustomer {
  customer: any // Prisma Customer row
  isNew: boolean
  name: string | null // customer.name (null if not set)
}

export interface ConversationContext {
  conversationId: string
  tenantId: string
  customerPhone: string
  customer?: any
  recentMessages: { role: string; content: string }[] // last 5, chronological
  activeFlow: string | null
  flowData: any | null
  cartItems: any[] | null
  lastIntent: R1Intent | null
  businessType: string
  businessName: string
}

export interface HandlerResult {
  response: any // RichResponse OR string OR null (if already sent via sendResponse)
  escalated: boolean // true if escalated to owner
  escalationId?: string // AiEscalationLog.id if escalated
  updatedFlow?: string | null // new activeFlow value (null = clear)
  updatedFlowData?: any // new flowData value (null = clear)
  updatedCartItems?: any[] // new cartItems value
  confidence?: number
}

export interface HandleMessageParams {
  tenantId: string
  conversationId: string
  customerPhone: string
  message: string
  channel: "whatsapp" | "widget" | "instagram" | "demo"
  isInteractiveReply?: boolean // WhatsApp list_reply / button_reply
  interactiveReplyId?: string // the id of the selected list row or button
  mediaType?: "text" | "image" | "audio" | "document" | "location" | "button" | "interactive"
}
