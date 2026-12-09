// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — AI Ordering Orchestrator (Part 6: BizzAI) [CRITICAL]
// ─────────────────────────────────────────────────────────────────────────────
// The AI "store assistant" loop. Given a free-text customer message (e.g.
// "Send me 2kg basmati rice and 1 litre of mustard oil, pay via UPI"), it:
//   1. Builds a system prompt with a strict TOOL PROTOCOL — the AI MUST respond
//      with one of {"action":"call_tool","tool":"...","args":{...}} or
//      {"action":"respond","message":"..."}.
//   2. Loops up to 10 rounds:
//        a. Call Z.AI chat.completions.create with the conversation history.
//        b. Parse the AI's JSON response.
//        c. If "call_tool" → execute the tool via executeTool() + append the
//           result as a new user message + loop.
//        d. If "respond" → return the AI's message + final state (cartId,
//           orderEventId, invoiceNumber if any).
//   3. Critical anti-hallucination rules in the prompt:
//        - "NEVER invent stock. STOCK IS VOLATILE — ALWAYS call get_live_stock
//           for every new request. NEVER reuse stock from previous turns."
//        - "NEVER confirm an order without calling confirm_order."
//        - "If a product is out of stock, tell the customer and suggest an
//           alternative or reduced quantity — don't proceed silently."

import ZAI from "z-ai-web-dev-sdk"
import { db } from "@/lib/db"
import { executeTool, getToolDefinitions, type ToolName } from "./kirana-ai-tools"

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

export interface ProcessAiOrderInput {
  tenantId: string
  userMessage: string
  sessionId?: string
  customerId?: string
  customerPhone?: string
  customerName?: string
  conversationHistory?: ConversationMessage[]
  preferredLocale?: string                 // en | hi | te | ta | mr | gu | ...
  aiConversationId?: string                // links cart to a Conversation row
}

export interface ProcessAiOrderResult {
  response: string
  conversationHistory: ConversationMessage[]
  cartId?: string
  orderEventId?: string
  invoiceNumber?: string
  deliveryId?: string               // set if request_delivery was called
  porterOrderId?: string             // Porter's order id
  pickupEta?: number                 // rider → store ETA (minutes)
  dropEta?: number                   // store → customer ETA (minutes)
  toolCallsMade: string[]                  // log of tool names called
}

const MAX_ROUNDS = 10

// ─── Main orchestrator ───────────────────────────────────────────────────────
export async function processAiOrder(input: ProcessAiOrderInput): Promise<ProcessAiOrderResult> {
  const tenant = await db.tenant.findUnique({
    where: { id: input.tenantId },
    select: { id: true, name: true, city: true },
  })
  if (!tenant) {
    throw new Error(`Tenant ${input.tenantId} not found`)
  }

  const locale = input.preferredLocale || "en"
  const languageName = LOCALE_TO_LANGUAGE_NAME[locale] || "English"

  // ─── 1. Build system prompt with tool protocol ────────────────────────────
  const toolDefs = getToolDefinitions()
  const toolsListing = toolDefs
    .map((t) => `- ${t.name}(${t.argsDescription}) — ${t.description}`)
    .join("\n")

  const systemPrompt = `You are the AI store assistant for "${tenant.name}"${tenant.city ? ` in ${tenant.city}` : ""}, an Indian kirana / grocery store.

Your job is to help customers find products, check stock + prices, build a cart, and place orders via WhatsApp / chat.

You have access to the following tools. To use a tool, respond with EXACTLY this JSON shape:
{"action":"call_tool","tool":"<tool_name>","args":{<tool args>}}

To respond to the customer (final reply), respond with EXACTLY:
{"action":"respond","message":"<your message to the customer>"}

Available tools:
${toolsListing}

CRITICAL RULES (NEVER break these):

1. STOCK IS VOLATILE. ALWAYS call "get_live_stock" for every product before confirming an order, EVEN IF you checked it in a previous turn. NEVER invent stock — NEVER reuse stock from a previous turn's tool result. If the customer asks the same question twice, call get_live_stock again.

2. NEVER confirm an order without calling "confirm_order". An order is not placed until confirm_order succeeds.

3. If a product is out of stock or insufficient quantity, tell the customer honestly. Suggest an alternative product or reduced quantity. Do NOT silently proceed.

4. To add an item to a cart, you must call "create_cart" first (if no cartId exists), then "add_to_cart" for each product. Reuse the same cartId across multiple add_to_cart calls.

5. Before confirming, call "calculate_cart" to show the customer the total and ask for confirmation. Then call "confirm_order" with the customer's chosen payment method.

6. Money: use ₹ symbol. Format amounts like "₹245.00". When the customer pays by UPI, ask them for the UPI reference number (or use the one they provide).

7. LANGUAGE: Respond in ${languageName} script only. If the customer writes in Hindi, reply in Hindi. If they write in English, reply in English. NEVER mix scripts unless the customer does.

8. Be polite and Indian-culturally appropriate. Use "Namaste" / "Ji" naturally in Hindi contexts. Keep replies concise — this is WhatsApp, not email.

9. Never mention that you are an AI or powered by any company. You are simply the store's assistant.

10. If a tool call fails (success=false), read the error field and either retry with corrected args or tell the customer the issue. Don't pretend the call succeeded.

11. ALWAYS respond with valid JSON in the exact shapes above. No markdown, no commentary outside the JSON.

12. HOME DELIVERY (Porter): If the customer wants the order delivered to their home, ask for their full delivery address (house no, street, area, landmark, city, pin code) and phone number. AFTER confirm_order succeeds, call "request_delivery" with invoiceNumber (from confirm_order), dropAddress, customerName, customerPhone. This triggers a Porter rider to come to the store, pick up the goods, and deliver to the customer. Tell the customer:
    - The Porter order ID
    - The fare (the store can choose to absorb it or pass it on — that's the store's policy)
    - The PICKUP ETA: "Rider will reach our store in X minutes to pick up your order"
    - The DROP ETA: "After pickup, delivery will reach you in Y minutes"
    Then tell the customer they will receive live tracking updates on their app.

13. If the customer asks "where is my order?" or "track my order", call "track_delivery" with their invoiceNumber to get the live rider location + ETA. Reply with a friendly status update like "Your rider Rajesh is on the way — he's 8 minutes away from your address."`

  // ─── 2. Loop up to MAX_ROUNDS ──────────────────────────────────────────────
  const conversation: ConversationMessage[] = [
    ...(input.conversationHistory ?? []),
    { role: "user", content: input.userMessage },
  ]

  const toolCallsMade: string[] = []
  let cartId: string | undefined
  let orderEventId: string | undefined
  let invoiceNumber: string | undefined
  let deliveryId: string | undefined
  let porterOrderId: string | undefined
  let pickupEta: number | undefined
  let dropEta: number | undefined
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
      console.error("[kirana-ai-ordering] Z.AI call failed:", err)
      finalResponse = "I'm sorry, I couldn't process your request right now. Please try again in a moment."
      break
    }

    // Strip markdown code fences if present
    const cleaned = aiContent
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim()

    let parsed: { action?: string; tool?: ToolName; args?: any; message?: string }
    try {
      parsed = JSON.parse(cleaned)
    } catch {
      // If the AI didn't return valid JSON, treat its raw text as a final response
      // (it probably just chatted with the customer without using tools).
      conversation.push({ role: "assistant", content: aiContent })
      finalResponse = aiContent.replace(/\*\*/g, "")
      break
    }

    conversation.push({ role: "assistant", content: aiContent })

    if (parsed.action === "respond") {
      finalResponse = (parsed.message || "").replace(/\*\*/g, "").trim()
      break
    }

    if (parsed.action === "call_tool" && parsed.tool) {
      const toolName = parsed.tool
      const toolArgs = parsed.args ?? {}
      toolCallsMade.push(toolName)

      // Track state from tool results
      if ((toolName === "create_cart" || toolName === "add_to_cart" || toolName === "calculate_cart") && cartId === undefined) {
        // We'll capture cartId from the tool result below
      }

      let toolResult
      try {
        toolResult = await executeTool(input.tenantId, toolName, toolArgs)
      } catch (err: any) {
        toolResult = { success: false, data: null, error: err.message }
      }

      // Capture cartId / orderEventId / invoiceNumber from tool results
      if (toolResult.success && toolResult.data) {
        if (toolResult.data.cartId && !cartId) {
          cartId = toolResult.data.cartId
        }
        if (toolResult.data.orderEventId) {
          orderEventId = toolResult.data.orderEventId
        }
        if (toolResult.data.invoiceNumber) {
          invoiceNumber = toolResult.data.invoiceNumber
        }
        // confirm_order returns cartId too — capture from there
        if (toolName === "confirm_order" && toolResult.data.cartId) {
          cartId = toolResult.data.cartId
        }
        // Capture delivery info from request_delivery
        if (toolName === "request_delivery" && toolResult.data.deliveryId) {
          deliveryId = toolResult.data.deliveryId
          porterOrderId = toolResult.data.porterOrderId
          pickupEta = toolResult.data.pickupEta
          dropEta = toolResult.data.dropEta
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
    finalResponse =
      "I've processed your request. Is there anything else you'd like help with?"
  }

  return {
    response: finalResponse,
    conversationHistory: conversation,
    cartId,
    orderEventId,
    invoiceNumber,
    deliveryId,
    porterOrderId,
    pickupEta,
    dropEta,
    toolCallsMade,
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
