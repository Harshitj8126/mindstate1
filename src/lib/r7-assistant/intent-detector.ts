// src/lib/r7-assistant/intent-detector.ts
//
// R7 Personal Assistant — Phase 1A: Intent Detector.
//
// Classifies the owner's WhatsApp message into one of 12 R7-specific intents
// (briefing, query, command, insight, staff, escalation_review, proposal_review,
// compliance, competitor, voice_query, out_of_scope, greeting). Uses the LLM
// (simpleChat from src/lib/ai.ts) — same pattern as R1's intent-detector.ts.
//
// If the owner is in an active flow (e.g. "r7_command" for a multi-step
// reorder flow), the in-flow detector returns the flow intent without an LLM
// call (deterministic — same pattern as R1's detectIntentInFlow).

import { simpleChat } from "@/lib/ai"
import type { R7Intent, R7IntentDetectionResult } from "./types"
import { getR7VerticalSystemContext, getR7VerticalIntentExamples } from "./vertical-configs"

// ─── System prompt ───────────────────────────────────────────────────────────
const R7_INTENT_SYSTEM_PROMPT = `You are an intent classifier for an AI Personal Assistant to a small business owner on WhatsApp.
Classify the owner's message into exactly one of these intents:

- briefing: Owner asks for a daily briefing or summary. Includes "brief me", "what happened today", "दिन का सारांश", "summary", "how was today", "any updates".
- query: Owner asks a factual question about their business. Includes "how much revenue", "what's my stock", "GST कितना बकाया", "how many customers", "what's selling well".
- command: Owner gives a direct command to take an action. Includes "reorder", "send a broadcast", "create an invoice", "approve", "reject", "cancel", "remind Priya".
- insight: Owner asks for analysis or recommendations. Includes "who are my top customers", "what's my profit margin", "which products are expiring", "what should I do".
- staff: Owner manages staff. Includes "tell Rajesh", "who's on leave", "schedule a meeting", "shift reminder", "staff schedule".
- escalation_review: Owner reviews escalated customer conversations. Includes "show me escalations", "what did R1 escalate", "escalated conversations".
- proposal_review: Owner reviews pending AI proposals. Includes "show me proposals", "approve the promo", "reject the reorder", "pending actions".
- compliance: Owner asks about compliance. Includes "GST due", "FSSAI expiry", "license renewal", "compliance items", "TDS payment".
- competitor: Owner asks about competitors. Includes "competitor prices", "what are others charging", "market rates".
- voice_query: The message is a transcribed voice note. Classify it into one of the above intents (not "voice_query" — that's a meta-intent set by the voice handler before classification).
- out_of_scope: Message that R7 can't handle (personal question, unrelated to business).
- greeting: Owner says "hi", "hello", "namaste", "hey".

Also extract entities if present:
- requestedMetric: "revenue" / "stock" / "khaata" / "gst" / "profit" / "customers" / "sales"
- requestedAction: "reorder" / "send" / "create" / "approve" / "reject" / "cancel" / "remind"
- requestedTarget: product name, customer name, proposal name
- requestedQuantity: number
- requestedUnit: "bags" / "kg" / "liters" / "pieces" / "units"

Respond as JSON only, no prose:
{"intent": "<one of the 12>", "confidence": <0.0-1.0>, "reasoning": "<one sentence>", "extractedEntities": {...}}`

// ─── Main intent detection function ───────────────────────────────────────────
export async function detectR7Intent(params: {
  tenantId: string
  message: string
  history: { role: string; content: string }[]
  businessType: string
  businessName: string
  activeFlow: string | null
}): Promise<R7IntentDetectionResult> {
  // If we're already in an active flow (e.g. "r7_command"), bias the detection
  // toward continuing that flow — same pattern as R1's detectIntentInFlow.
  if (params.activeFlow && params.activeFlow.startsWith("r7_")) {
    return detectR7IntentInFlow(params)
  }

  const historyText = params.history
    .slice(-5)
    .map((m) => `${m.role}: ${m.content}`)
    .join("\n")

  // Inject per-vertical system context + intent examples (same pattern as R1).
  const verticalContext = getR7VerticalSystemContext(params.businessType)
  const verticalExamples = getR7VerticalIntentExamples(params.businessType)
  const fullSystemPrompt = `${R7_INTENT_SYSTEM_PROMPT}${verticalExamples}\n\nBusiness context: ${verticalContext}`

  const userPrompt = `Business type: ${params.businessType}
Business name: ${params.businessName}
Owner message: ${params.message}
Recent conversation:
${historyText || "(no prior messages)"}

Classify the intent:`

  const raw = await simpleChat(fullSystemPrompt, userPrompt)

  try {
    // Extract the first JSON object from the response (the LLM sometimes
    // wraps it in markdown code fences — same pattern as R1).
    const jsonMatch = raw.match(/\{[\s\S]*\}/)
    if (!jsonMatch) {
      return {
        intent: "out_of_scope",
        confidence: 0.3,
        reasoning: `No JSON object found in LLM response: ${raw.slice(0, 100)}`,
      }
    }
    const parsed = JSON.parse(jsonMatch[0])
    const validIntents: R7Intent[] = [
      "briefing",
      "query",
      "command",
      "insight",
      "staff",
      "escalation_review",
      "proposal_review",
      "compliance",
      "competitor",
      "voice_query",
      "out_of_scope",
      "greeting",
    ]
    const intent = validIntents.includes(parsed.intent) ? parsed.intent : "out_of_scope"
    return {
      intent,
      confidence: typeof parsed.confidence === "number" ? parsed.confidence : 0.5,
      reasoning: parsed.reasoning || "",
      extractedEntities: parsed.extractedEntities,
    }
  } catch {
    return {
      intent: "out_of_scope",
      confidence: 0.3,
      reasoning: `Failed to parse LLM response: ${raw.slice(0, 100)}`,
    }
  }
}

// ─── In-flow intent detection (deterministic, no LLM call) ────────────────────
// If the owner is in an active flow (e.g. "r7_command" for a multi-step
// reorder), the message is a continuation (e.g. "yes", "5000", "Sharma
// Distributors") or a cancellation ("cancel", "stop", "exit"). Return the
// flow intent + extract any entities — same pattern as R1's detectIntentInFlow.
async function detectR7IntentInFlow(params: {
  message: string
  activeFlow: string | null
}): Promise<R7IntentDetectionResult> {
  const cancelKeywords = [
    "cancel",
    "stop",
    "exit",
    "never mind",
    "give up",
    "abort",
    "cancel it",
  ]
  if (cancelKeywords.some((k) => params.message.toLowerCase().includes(k))) {
    return {
      intent: "command", // command intent handles flow cancellation
      confidence: 0.9,
      reasoning: `Owner cancelled the ${params.activeFlow} flow`,
      extractedEntities: { requestedAction: "__cancel__" },
    }
  }
  // Map the active flow back to the intent that started it.
  const flowToIntent: Record<string, R7Intent> = {
    r7_command: "command",
    r7_proposal_review: "proposal_review",
    r7_staff: "staff",
    r7_document: "command",  // Phase 4 deep validation: document flow continues as command
    r7_review_response: "command",  // Phase 3 draft review response flow
  }
  return {
    intent: (params.activeFlow && flowToIntent[params.activeFlow]) || "query",
    confidence: 0.95,
    reasoning: `Continuing the active ${params.activeFlow} flow`,
  }
}
