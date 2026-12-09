// src/lib/r7-assistant/types.ts
//
// R7 Personal Assistant — Phase 1A: shared types for the Conversation Manager.
//
// R7 is the owner's "AI Chief of Staff" — the owner talks to R7 via WhatsApp
// (their personal WhatsApp, identified by Tenant.ownerPhone). R7 detects the
// owner's intent (briefing, query, command, insight, staff, escalation_review,
// proposal_review, compliance, competitor, voice_query, out_of_scope, greeting)
// and routes to a handler. The handler returns a response (string OR RichResponse)
// + optional updatedFlow/updatedFlowData for multi-step flows (e.g. the reorder
// command flow: "reorder rice" → which rice? → how much? → which supplier?).
//
// Phase 1A wires the greeting + escalation_review + proposal_review handlers
// (fully functional) + stubs for briefing/query/command/insight/staff/compliance/
// competitor/voice_query (returning "This feature will be available after Phase
// X is complete"). Later phases replace the stubs with real implementations.

// ─── Intent labels ───────────────────────────────────────────────────────────
// R7 supports 12 owner-specific intents. The intent-detector (LLM-based)
// classifies every owner message into one of these.
export type R7Intent =
  | "briefing"          // owner asks "brief me" / "what happened today?" / "दिन का सारांश दो"
  | "query"             // owner asks a factual question ("how much revenue this week?")
  | "command"           // owner gives a direct command ("reorder 50 bags of rice")
  | "insight"           // owner asks for analysis ("who are my top customers?")
  | "staff"             // owner manages staff ("tell Rajesh his shift starts at 10")
  | "escalation_review" // owner reviews escalations ("show me escalated conversations")
  | "proposal_review"   // owner reviews pending proposals ("approve the Diwali promo")
  | "compliance"        // owner asks about compliance ("when is my GST due?")
  | "competitor"        // owner asks about competitors ("what are other salons charging?")
  | "voice_query"       // owner sent a voice note (meta-intent — set by the voice handler before classification)
  | "out_of_scope"      // message R7 can't handle (personal question, unrelated to business)
  | "greeting"          // owner says "hi" / "hello" / "namaste" / "hey"

export interface R7IntentDetectionResult {
  intent: R7Intent
  confidence: number // 0.0 - 1.0
  reasoning: string // LLM's explanation for the choice (for debugging)
  extractedEntities?: {
    // Pre-extracted entities for the handler (e.g. "reorder 50 bags of rice" →
    // requestedAction="reorder", requestedQuantity=50, requestedUnit="bags",
    // requestedTarget="rice").
    requestedMetric?: string   // "revenue" / "stock" / "khaata" / "gst" / "profit" / "customers" / "sales"
    requestedAction?: string   // "reorder" / "send" / "create" / "approve" / "reject" / "cancel" / "remind"
    requestedTarget?: string   // product name, customer name, proposal name
    requestedQuantity?: number // 50
    requestedUnit?: string     // "bags" / "kg" / "liters" / "pieces" / "units"
  }
}

// ─── Conversation Context ───────────────────────────────────────────────────
// Mirrors R1's ConversationContext. Loaded at the top of handleOwnerMessage
// from the ConversationState + Tenant + recent Message rows.
export interface R7ConversationContext {
  conversationId: string
  tenantId: string
  ownerPhone: string
  ownerName: string | null
  businessType: string
  businessName: string
  recentMessages: { role: string; content: string }[] // last 5, chronological
  activeFlow: string | null    // "r7_command" | "r7_proposal_review" | "r7_staff" | null
  flowData: any | null          // JSON-parsed flow state (multi-step commands, etc.)
  lastIntent: R7Intent | null
}

// ─── Handler Result ──────────────────────────────────────────────────────────
// Mirrors R1's HandlerResult. Each intent handler returns this.
export interface R7HandlerResult {
  response: any // string OR RichResponse OR null (if sent via sendRichResponse inside the handler)
  escalated: boolean // true if R7 escalated to the owner (rare — the owner IS the user)
  updatedFlow?: string | null // new activeFlow value (null = clear the flow)
  updatedFlowData?: any // new flowData value (null = clear the flow data)
}

// ─── Handle Message Params ──────────────────────────────────────────────────
// Mirrors R1's HandleMessageParams. Passed to handleOwnerMessage from the
// WhatsApp webhook (whatsapp-service.ts:receiveMessage) or from the dashboard
// chat surface (POST /api/v1/r7/message).
export interface R7HandleMessageParams {
  tenantId: string
  conversationId: string
  ownerPhone: string
  message: string
  channel: "whatsapp" | "dashboard" | "voice"
  isInteractiveReply?: boolean // WhatsApp button_reply / list_reply
  interactiveReplyId?: string // the id of the selected button or list row
  mediaType?: "text" | "image" | "audio" | "document" | "button" | "interactive"
}

// ─── Handle Owner Message Result ─────────────────────────────────────────────
// Returned by handleOwnerMessage to the caller (WhatsApp webhook or dashboard).
export interface HandleOwnerMessageResult {
  responseSent: boolean
  intent: R7Intent
}
