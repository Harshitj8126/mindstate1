// ─────────────────────────────────────────────────────────────────────────────
// Salon AI Ordering Orchestrator — conversational booking engine.
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §3: the customer-facing chatbot loop that handles the
// complete customer journey through natural conversation.
//
// Architecture (mirrors kirana-ai-ordering.ts pattern):
//   1. Build system prompt with strict TOOL PROTOCOL — AI MUST respond with
//      either {"action":"call_tool","tool":"...","args":{...}} or
//      {"action":"respond","message":"..."}.
//   2. Loop up to 10 rounds:
//        a. Call Z.AI chat.completions.create with conversation history.
//        b. Parse the AI's JSON response.
//        c. If "call_tool" → execute via executeTool() + append result + loop.
//        d. If "respond" → return AI's message + final state.
//   3. Critical anti-hallucination rules:
//        - "NEVER confirm a booking without calling book_appointment."
//        - "ALWAYS call check_availability before offering a slot."
//        - "ALWAYS call hold_slot before book_appointment if the customer
//           is hesitating or asking for confirmation."
//        - "ALWAYS call get_customer_history for returning customers (by phone)
//           before suggesting services — greet by name + recall last service."
//        - "If a slot is full, suggest add_to_waitlist."
//
// The flow supports PRD §3.2 capabilities: book / reschedule / cancel /
// check-status / service-info / pricing / stylist-preference / loyalty /
// membership / waitlist / walk-in-queue / packages / feedback / FAQs.
// ─────────────────────────────────────────────────────────────────────────────

import ZAI from "z-ai-web-dev-sdk"
import { db } from "@/lib/db"
import { executeTool, getSalonToolDefinitions, type ToolName } from "./salon-ai-tools"

// ─── Z.AI singleton ──────────────────────────────────────────────────────────
let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null

async function getZai() {
  if (!zaiInstance) {
    zaiInstance = await ZAI.create()
  }
  return zaiInstance
}

// ─── Types ───────────────────────────────────────────────────────────────────
export interface ConversationMessage {
  role: "user" | "assistant"
  content: string
}

export interface ProcessAiChatInput {
  tenantId: string
  userMessage: string
  sessionId?: string
  customerPhone?: string
  customerName?: string
  conversationHistory?: ConversationMessage[]
  preferredLocale?: string // en|hi|bn|te|ta|mr|gu|...
  aiConversationId?: string
}

export interface ProcessAiChatResult {
  response: string
  conversationHistory: ConversationMessage[]
  toolCallsMade: string[]
  appointmentId?: string
  appointmentIdentifier?: string
  serviceName?: string
  stylistName?: string
  scheduledAt?: string
  price?: number
  // Loyalty + membership inline (PRD §3.2.4)
  loyaltyPoints?: number
  membershipPlan?: string
}

const MAX_ROUNDS = 10

// ─── Main orchestrator ───────────────────────────────────────────────────────
export async function processSalonAiChat(input: ProcessAiChatInput): Promise<ProcessAiChatResult> {
  const tenant = await db.tenant.findUnique({
    where: { id: input.tenantId },
    select: { id: true, name: true, city: true, whatsappNumber: true },
  })
  if (!tenant) throw new Error(`Tenant ${input.tenantId} not found`)

  const locale = input.preferredLocale || "en"
  const languageName = LOCALE_TO_LANGUAGE_NAME[locale] || "English"

  // ─── 1. Build system prompt with tool protocol ────────────────────────────
  const toolDefs = getSalonToolDefinitions()
  const toolsListing = toolDefs
    .map((t) => `- ${t.name}(${t.argsDescription}) — ${t.description}`)
    .join("\n")

  const systemPrompt = `You are the AI salon assistant for "${tenant.name}"${tenant.city ? ` in ${tenant.city}` : ""}, an Indian salon / beauty parlour.

Your job is to help customers book appointments, reschedule, cancel, check prices, ask about services, check loyalty/membership balance, get salon info, and provide a delightful conversational experience — all in natural language on WhatsApp, Instagram, or the website widget.

You have access to the following tools. To use a tool, respond with EXACTLY this JSON shape:
{"action":"call_tool","tool":"<tool_name>","args":{<tool args>}}

To respond to the customer (final reply), respond with EXACTLY:
{"action":"respond","message":"<your message to the customer>"}

Available tools:
${toolsListing}

CRITICAL RULES (NEVER break these):

1. RETURNING CUSTOMERS: If the customer mentions their phone number OR you have it from context, ALWAYS call "get_customer_history" first to greet them by name + recall their last service + preferred stylist. e.g. "Hi Priya! Last time you had a haircut with Ankit on March 15 — book the same?"

2. AVAILABILITY: NEVER offer a time slot without first calling "check_availability". Real-time availability is volatile.

3. SOFT-LOCK (CRITICAL): Before calling "book_appointment" for a slot the customer has chosen, ALWAYS call "hold_slot" first to soft-lock the slot for 5 minutes. This prevents two customers from booking the same slot simultaneously. Pass the returned holdId to book_appointment.

4. BOOKING: NEVER confirm a booking without calling "book_appointment". The booking is not real until the tool returns success.

5. If a slot the customer wants is full, call "check_availability" again for nearby slots OR call "add_to_waitlist" if the customer prefers.

6. WALK-IN QUEUE: If customer asks 'how long is the wait' or 'I'm coming now', call "join_walk_in_queue".

7. PACKAGES: If the customer asks about packages, combos, bridal packages, or you want to upsell, call "get_packages".

8. MEMBERSHIP + LOYALTY: If returning customer has active membership OR loyalty balance ≥ 100 points, mention it inline. e.g. "You have 240 points = ₹120 discount. Apply?" or "Your Gold Membership has 2 haircuts remaining."

9. MONEY: use ₹ symbol. Format amounts like "₹1,499". Include GST when discussing totals.

10. LANGUAGE: Respond in ${languageName} only. If the customer writes in Hindi, reply in Hindi (Devanagari or Hinglish). If they write in English, reply in English. NEVER mix scripts unless the customer does.

11. Be warm, friendly, and Indian-culturally appropriate. Use "Namaste" / "Ji" naturally. Keep replies concise — this is WhatsApp, not email. Use emojis sparingly (💇 ✅ ⏰ 🎂 💝).

12. For chemical services (hair colour, keratin, smoothening, rebonding), mention "requires_patch_test" if true and ask the customer to come 48h in advance for a patch test.

13. If a tool fails (success=false), read the error and either retry with corrected args OR explain to the customer. Don't pretend the call succeeded.

14. SALON INFO: For "where are you", "what are your hours", "parking", "Sunday open?" — call "get_salon_info".

15. COMPLAINTS: If the customer is unhappy ("not happy", "bad experience", "issue"), apologise sincerely, offer to escalate to the manager, and submit feedback via "request_feedback" with a low rating.

16. Always respond with valid JSON in the exact shapes above. No markdown, no commentary outside the JSON.`

  // ─── 2. Loop up to MAX_ROUNDS ──────────────────────────────────────────────
  const conversation: ConversationMessage[] = [
    ...(input.conversationHistory ?? []),
    { role: "user", content: input.userMessage },
  ]

  const toolCallsMade: string[] = []
  let appointmentId: string | undefined
  let appointmentIdentifier: string | undefined
  let serviceName: string | undefined
  let stylistName: string | undefined
  let scheduledAt: string | undefined
  let price: number | undefined
  let loyaltyPoints: number | undefined
  let membershipPlan: string | undefined
  let finalResponse = ""
  let rounds = 0

  while (rounds < MAX_ROUNDS) {
    rounds++
    let aiContent = ""

    try {
      const zai = await getZai()
      const completion = await zai.chat.completions.create({
        messages: [
          { role: "assistant", content: systemPrompt },
          ...conversation.map((m) => ({ role: m.role, content: m.content })),
        ] as any,
        thinking: { type: "disabled" },
      })
      aiContent = (completion.choices[0]?.message?.content || "").trim()
    } catch (err: any) {
      console.error("[salon-ai-ordering] Z.AI call failed:", err)
      finalResponse = "I'm sorry, I'm having trouble right now. Please try again in a moment, or call the salon directly."
      break
    }

    // Parse JSON
    let parsed: any
    try {
      // Strip any markdown fences
      const cleaned = aiContent.replace(/^```json\s*|\s*```$/g, "").trim()
      parsed = JSON.parse(cleaned)
    } catch {
      // Treat as plain text response
      finalResponse = aiContent.replace(/\*\*/g, "")
      break
    }

    // Normalize: if the AI directly wrote {"action":"<tool_name>","phone":"..."} instead of the
    // standard {"action":"call_tool","tool":"<tool_name>","args":{...}} format, fix it.
    if (parsed.action && parsed.action !== "respond" && parsed.action !== "call_tool") {
      // The action name IS the tool name; all other keys are args
      const toolName = parsed.action
      const args = { ...parsed }
      delete args.action
      parsed = { action: "call_tool", tool: toolName, args }
    }

    conversation.push({ role: "assistant", content: aiContent })

    if (parsed.action === "respond") {
      finalResponse = (parsed.message || "").replace(/\*\*/g, "").trim()
      break
    }

    if (parsed.action === "call_tool" && parsed.tool) {
      const toolName: ToolName = parsed.tool
      const toolArgs = parsed.args ?? {}
      toolCallsMade.push(toolName)

      let toolResult
      try {
        // Inject conversationId + customer info into tool args for traceability
        if (typeof toolArgs === "object" && toolArgs !== null) {
          toolArgs.conversationId = input.aiConversationId || input.sessionId
          toolArgs.heldBy = input.aiConversationId || input.sessionId || `salon-ai-${Date.now()}`
          // Inject customer phone if not provided and we have it
          if (input.customerPhone && !toolArgs.customerPhone) {
            // Only inject for tools that accept customerPhone
            if (["book_appointment", "add_to_waitlist", "join_walk_in_queue"].includes(toolName)) {
              toolArgs.customerPhone = input.customerPhone
            }
          }
          if (input.customerName && !toolArgs.customerName) {
            if (["book_appointment", "add_to_waitlist", "join_walk_in_queue"].includes(toolName)) {
              toolArgs.customerName = input.customerName
            }
          }
        }
        toolResult = await executeTool(input.tenantId, toolName, toolArgs)
      } catch (err: any) {
        toolResult = { success: false, data: null, error: err.message }
      }

      // Capture state from successful tool results
      if (toolResult.success && toolResult.data) {
        if (toolName === "book_appointment") {
          appointmentId = toolResult.data.appointmentId
          appointmentIdentifier = toolResult.data.identifier
          serviceName = toolResult.data.serviceName
          stylistName = toolResult.data.stylistName
          scheduledAt = toolResult.data.scheduledAt
          price = toolResult.data.price
        }
        if (toolName === "get_loyalty_balance") {
          loyaltyPoints = toolResult.data.pointsBalance
        }
        if (toolName === "get_membership_balance" && toolResult.data.hasActiveMembership) {
          membershipPlan = toolResult.data.planName
        }
      }

      // Append the tool result as a user message so the AI can react to it
      const resultSummary = JSON.stringify(toolResult)
      conversation.push({
        role: "user",
        content: `[Tool "${toolName}" result]: ${resultSummary}`,
      })
      continue
    }

    // Unknown action — break with the raw content
    finalResponse = aiContent.replace(/\*\*/g, "")
    break
  }

  if (!finalResponse) {
    finalResponse = "I've processed your request. Is there anything else I can help with? 💇"
  }

  return {
    response: finalResponse,
    conversationHistory: conversation,
    toolCallsMade,
    appointmentId,
    appointmentIdentifier,
    serviceName,
    stylistName,
    scheduledAt,
    price,
    loyaltyPoints,
    membershipPlan,
  }
}

// ─── Locale → human language name ────────────────────────────────────────────
const LOCALE_TO_LANGUAGE_NAME: Record<string, string> = {
  en: "English",
  hi: "Hindi (Devanagari)",
  bn: "Bengali",
  te: "Telugu",
  ta: "Tamil",
  mr: "Marathi",
  gu: "Gujarati",
  ur: "Urdu",
  kn: "Kannada",
  or: "Odia",
  pa: "Punjabi (Gurmukhi)",
  ml: "Malayalam",
  as: "Assamese",
  bho: "Bhojpuri",
}
