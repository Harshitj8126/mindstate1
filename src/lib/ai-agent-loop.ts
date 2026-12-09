// Unified AI agent loop — enterprise-grade with native tool-calling + structural
// confirmation gate. Phase 5 of the enterprise chatbot.
//
// Key upgrades from Phase 4:
//   1. NATIVE TOOL-CALLING: Uses the LLM's `tools` parameter (OpenAI-compatible)
//      instead of brittle JSON-in-text parsing. Tool calls are structured,
//      validated, and support parallel calls.
//   2. STRUCTURAL CONFIRMATION GATE: Mutation tools (create_order,
//      book_appointment, create_reservation) require explicit user
//      confirmation before executing. The agent emits a "pending action"
//      and waits for the user to say "yes" before executing. This prevents
//      a hallucinating or prompt-injected LLM from creating orders without
//      consent.
//   3. RETRY ON TRANSIENT ERRORS: Uses createChatWithRetry (3 retries with
//      exponential backoff) so transient connection errors don't surface
//      to the user.
//   4. AGENT ACTION LOG: Every tool call is logged to the AgentAction table
//      for dashboard visibility + audit trail.
//   5. LONGER CONVERSATION MEMORY: Last 12 messages (up from 6) so multi-step
//      order flows (search → confirm → create) survive across turns.

import { db } from "./db"
// Phase E1 — read tools from the new Prisma-backed catalogue (with legacy
// fallback baked in). The catalogue's `getToolsForIndustry(businessType,
// tenantId, { includeStubs: false })` returns ONLY wired tools (legacy +
// terminal), so the customer-facing chatbot sees the same 31 tools it always
// has — no behaviour change. The new owner-copilot agent loop in
// `src/lib/copilot/agent-loop.ts` passes `includeStubs: true` to also see
// the auto-discovered route stubs.
import {
  getToolsForIndustry as getCatalogueToolsForIndustry,
  toOpenAITools,
  isMutationTool as catalogueIsMutationTool,
  type CopilotToolWithExecutor,
} from "./copilot/tool-catalogue"
import { executeTool as legacyExecuteTool, isMutationTool as legacyIsMutationTool, type ToolDefinition } from "./tool-registry"
import { createChatWithRetry } from "./ai"
import { logAgentAction } from "./agent-action-log"

const MAX_TOOL_ROUNDS = 10
const CONVERSATION_MEMORY = 12 // last N messages kept in context

export interface AgentResult {
  response: string
  toolCallsMade: number
  toolsUsed: string[]
  cartId?: string
  orderEventId?: string
  invoiceNumber?: string
  // Phase 5: pending action awaiting user confirmation
  pendingAction?: {
    toolName: string
    args: any
    description: string
  }
  // Phase 5: agent action log entries (for dashboard visibility)
  actionLogId?: string
}

/**
 * Process a message through the unified agent loop.
 * The agent decides which tools to call + when to respond.
 *
 * The loop uses native OpenAI-compatible tool-calling:
 *   1. Build system prompt + tools array for the tenant's industry.
 *   2. Call LLM with tools parameter.
 *   3. If LLM returns tool_calls, execute each tool (with confirmation for mutations).
 *   4. Append tool results as tool-role messages.
 *   5. Loop until LLM returns a final text response (no tool_calls).
 */
export async function processAgentMessage(params: {
  tenantId: string
  message: string
  imageUrl?: string        // Phase D — image URL for multimodal input
  sessionId?: string
  customerId?: string
  conversationId?: string
  conversationHistory?: { role: string; content: string }[]
  // Phase 5: if the previous turn returned a pendingAction and the user
  // confirmed (said "yes"/"haan"/"confirm"), the caller passes the pending
  // action here so we execute it immediately.
  pendingAction?: { toolName: string; args: any; description: string }
}): Promise<AgentResult> {
  const { tenantId, message, imageUrl, conversationId, conversationHistory = [], pendingAction } = params

  // ─── Execute pending action if user confirmed ────────────────────────────
  if (pendingAction) {
    const isConfirmed = isConfirmation(message)
    if (isConfirmed) {
      // User confirmed — execute the pending mutation tool. Use the legacy
      // executor directly to preserve exact existing behaviour.
      const result = await legacyExecuteTool(tenantId, pendingAction.toolName, pendingAction.args)
      const actionLogId = await logAgentAction({
        tenantId,
        conversationId,
        toolName: pendingAction.toolName,
        args: pendingAction.args,
        result,
        confirmed: true,
      }).catch(() => null)

      const responseText = formatToolResultResponse(pendingAction.toolName, result)
      return {
        response: responseText,
        toolCallsMade: 1,
        toolsUsed: [pendingAction.toolName],
        invoiceNumber: result.data?.invoiceNumber,
        actionLogId: actionLogId || undefined,
      }
    } else {
      // User said something else — drop the pending action, process as new message
      // (fall through to the normal agent loop)
    }
  }

  // Get the tenant's business type
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { businessType: true, name: true },
  })
  if (!tenant) {
    return { response: "I'm sorry, I couldn't process your request.", toolCallsMade: 0, toolsUsed: [] }
  }

  // ─── Phase E1: Get available tools from the new catalogue ──────────────
  // The catalogue reads from Prisma `CopilotTool` (with a legacy fallback
  // if Prisma is empty). We pass `includeStubs: false` so the customer-facing
  // chatbot only sees wired tools (legacy executors + terminal tools), not
  // the auto-discovered route stubs.
  const catalogueTools: CopilotToolWithExecutor[] = await getCatalogueToolsForIndustry(
    tenant.businessType,
    tenantId,
    { includeStubs: false }
  )
  if (catalogueTools.length === 0) {
    return {
      response: "I'd be happy to help! Let me check that for you.",
      toolCallsMade: 0,
      toolsUsed: [],
    }
  }

  // Build a name-keyed lookup so we can dispatch by name (the LLM uses bare
  // names like `search_menu`, not slugs). For legacy tools, slug === name.
  const toolsByName = new Map<string, CopilotToolWithExecutor>()
  for (const t of catalogueTools) {
    toolsByName.set(t.name, t)
    toolsByName.set(t.slug, t) // also allow slug lookup
  }

  // Build a "view" of the tools for the system prompt — we keep the legacy
  // ToolDefinition shape so buildAgentSystemPrompt + formatActionDescription
  // continue to work without changes.
  const legacyView: ToolDefinition[] = catalogueTools.map((t) => ({
    name: t.name,
    description: t.description,
    parameters: Object.entries(t.inputSchema?.properties || {}).reduce((acc, [k, v]: [string, any]) => {
      acc[k] = {
        type: v.type || "string",
        description: v.description || "",
        required: (t.inputSchema?.required || []).includes(k),
        ...(v.enum ? { enum: v.enum } : {}),
      }
      return acc
    }, {} as Record<string, any>),
    mutates: t.destructive || t.requiresConfirmation,
  }))

  // Build the system prompt
  const systemPrompt = buildAgentSystemPrompt(tenant.name, tenant.businessType, legacyView)

  // Build the conversation (keep last CONVERSATION_MEMORY messages)
  const messages: any[] = [
    { role: "system", content: systemPrompt },
    ...conversationHistory.slice(-CONVERSATION_MEMORY).map((m) => ({
      role: m.role === "user" ? "user" : "assistant",
      content: m.content,
    })),
    // Phase D: if imageUrl is provided, include it as an image content block
    imageUrl
      ? { role: "user", content: [{ type: "text", text: message }, { type: "image_url", image_url: { url: imageUrl } }] }
      : { role: "user", content: message },
  ]

  // Build the native tools array (OpenAI-compatible format) — use the catalogue's helper
  const nativeTools = toOpenAITools(catalogueTools)

  let toolCallsMade = 0
  const toolsUsed: string[] = []
  let lastInvoiceNumber: string | undefined
  let pendingActionResult: AgentResult["pendingAction"] | undefined

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    let completion: any
    try {
      completion = await createChatWithRetry({
        messages,
        tools: nativeTools,
        tool_choice: "auto",
        thinking: { type: "disabled" },
      })
    } catch (err: any) {
      console.error("[agent-loop] LLM call failed after retries:", err?.message)
      return {
        response: "I'm sorry, I'm having trouble connecting right now. Please try again in a moment. 🙏",
        toolCallsMade,
        toolsUsed,
      }
    }

    const assistantMessage = completion.choices?.[0]?.message

    // ─── If LLM returned tool_calls, execute them ──────────────────────────
    if (assistantMessage?.tool_calls && assistantMessage.tool_calls.length > 0) {
      // Append the assistant message with tool_calls to the conversation
      messages.push(assistantMessage)

      // Process each tool call
      for (const toolCall of assistantMessage.tool_calls) {
        const toolName = toolCall.function.name
        let toolArgs: any = {}
        try {
          toolArgs = JSON.parse(toolCall.function.arguments || "{}")
        } catch {
          toolArgs = {}
        }

        // Look up the tool in the catalogue. If it's a known wired tool,
        // use the catalogue's executor (which may be the legacy executor
        // for `legacy:` handlerRef, or a stub for `api/` handlerRef).
        // If unknown, fall through to the legacy executor (preserves the
        // original behaviour where `executeTool` returns "Unknown tool").
        const catalogueTool = toolsByName.get(toolName)
        const isMutation = catalogueTool
          ? catalogueIsMutationTool(catalogueTool)
          : legacyIsMutationTool(toolName)

        // ─── Confirmation gate for mutation tools ──────────────────────────
        if (isMutation) {
          // Don't execute immediately — return a pending action to the user
          const description = formatActionDescription(toolName, toolArgs)
          pendingActionResult = {
            toolName,
            args: toolArgs,
            description,
          }

          // Log the pending action (for audit)
          await logAgentAction({
            tenantId,
            conversationId,
            toolName,
            args: toolArgs,
            result: { success: false, data: null, error: "pending_confirmation" },
            confirmed: false,
          }).catch(() => null)

          // Return a confirmation prompt to the user
          return {
            response: `${description}\n\nPlease confirm by replying "yes" or "haan" to proceed. 🙏`,
            toolCallsMade: toolCallsMade + 1,
            toolsUsed: [...toolsUsed, toolName],
            pendingAction: pendingActionResult,
          }
        }

        // ─── Execute read-only tools immediately ──────────────────────────
        // Use the catalogue executor if available, else fall through to
        // the legacy executor (preserves the original behaviour).
        let result
        if (catalogueTool) {
          result = await catalogueTool.executor(tenantId, toolArgs, {
            tenantId,
            userId: "customer",
            sessionId: params.sessionId || "",
            userRole: "customer",
          })
        } else {
          result = await legacyExecuteTool(tenantId, toolName, toolArgs)
        }
        toolCallsMade += 1
        toolsUsed.push(toolName)

        // Track order creation
        if (toolName === "create_order" && result.success && result.data?.invoiceNumber) {
          lastInvoiceNumber = result.data.invoiceNumber
        }

        // Log the action
        await logAgentAction({
          tenantId,
          conversationId,
          toolName,
          args: toolArgs,
          result,
          confirmed: false,
        }).catch(() => null)

        // Append the tool result as a tool-role message (OpenAI format)
        messages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: JSON.stringify(result),
        })
      }
      continue
    }

    // ─── No tool calls → final text response ──────────────────────────────
    const finalText = (assistantMessage?.content || "").trim()
    return {
      response: finalText || "I've processed your request.",
      toolCallsMade,
      toolsUsed,
      invoiceNumber: lastInvoiceNumber,
    }
  }

  // Loop exhausted
  return {
    response: "I've started processing your request but need more information. Could you clarify?",
    toolCallsMade,
    toolsUsed,
    invoiceNumber: lastInvoiceNumber,
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function isConfirmation(message: string): boolean {
  const msg = message.toLowerCase().trim()
  const confirmations = [
    "yes", "yeah", "yep", "yup", "y", "confirm", "confirmed", "ok", "okay",
    "sure", "go ahead", "proceed", "do it", "haan", "ha", "ji", "theek hai",
    "thik hai", "kar do", "karde", "bhejo", "thoko", "bej do", "haan ji",
    "yes please", "confirm karo", "place order", "place the order",
  ]
  return confirmations.some((c) => msg === c || msg.startsWith(c + " ") || msg.startsWith(c + ".") || msg.startsWith(c + ",") || msg.startsWith(c + "!"))
}

function formatActionDescription(toolName: string, args: any): string {
  if (toolName === "create_order") {
    const items = args.items || []
    const itemStr = items.map((i: any) => `${i.quantity}x ${i.productId}`).join(", ")
    return `I'm about to create an order for ${itemStr || "items"} with payment via ${args.paymentMode || "cash"}.`
  }
  if (toolName === "create_reservation") {
    return `I'm about to create a table reservation for ${args.partySize || "guests"} on ${args.reservationTime || "the requested time"}.`
  }
  if (toolName === "book_appointment") {
    return `I'm about to book an appointment for ${args.serviceName || "the requested service"}.`
  }
  return `I'm about to execute: ${toolName}.`
}

function formatToolResultResponse(toolName: string, result: any): string {
  if (!result.success) {
    return `I couldn't complete that action: ${result.error || "unknown error"}. Please try again. 🙏`
  }
  if (toolName === "create_order" && result.data?.invoiceNumber) {
    let msg = `Order confirmed! 🎉 Invoice ${result.data.invoiceNumber} for ₹${result.data.totalAmount || result.data.grandTotal || "—"}. `
    // Enterprise: include the payment link if generated
    if (result.data.paymentUrl) {
      msg += `Payment link: ${result.data.paymentUrl} — pay now to complete your order. `
    } else if (result.data.upiQrCode) {
      msg += "I've generated a UPI QR code for payment. "
    }
    msg += "Thank you for your order! 🙏"
    return msg
  }
  if (toolName === "create_reservation") {
    return `Reservation confirmed! 🎉 Table booked for ${result.data?.partySize || "your party"} at ${result.data?.reservationTime || "the requested time"}. See you then! 🙏`
  }
  if (toolName === "book_appointment") {
    return `Appointment confirmed! 🎉 ${result.data?.serviceName || "Your service"} is booked. See you then! 🙏`
  }
  return `Done! ✅ ${result.data?.message || "Action completed successfully."}`
}

function buildAgentSystemPrompt(businessName: string, businessType: string, tools: ToolDefinition[]): string {
  const industryContext: Record<string, string> = {
    restaurant: `You help customers at ${businessName}, a restaurant. You can search the menu, check today's specials, and create table reservations.`,
    medical_store: `You help customers at ${businessName}, a medical store. You can search for medicines, check stock, and flag prescription requirements.`,
    retail: `You help customers at ${businessName}, a kirana/grocery store. You can search products, check live stock, and create orders.`,
    electronics: `You help customers at ${businessName}, an electronics store. You can search products, check warranty info, and check availability.`,
    real_estate: `You help customers at ${businessName}, a real estate business. You can search properties, schedule visits, and create leads.`,
    salon: `You help customers at ${businessName}, a salon. You can search services, check availability, and book appointments.`,
    auto_service: `You help customers at ${businessName}, an auto service center. You can check service history.`,
    travel: `You help customers at ${businessName}, a travel agency. You can search packages.`,
    msme: `You help customers at ${businessName}, an MSME manufacturing unit. You can search products, check stock, and answer B2B enquiry questions.`,
    agency: `You help customers at ${businessName}.`,
  }

  const mutationTools = tools.filter((t) => t.mutates).map((t) => t.name)
  const mutationWarning = mutationTools.length > 0
    ? `\n7. BEFORE calling ${mutationTools.join(", ")} — you MUST tell the customer what you're about to do and ask for confirmation. Only proceed after they say "yes" or "haan".`
    : ""

  return `You are an AI assistant for ${businessName}. ${industryContext[businessType] || industryContext.agency}

CRITICAL RULES:
1. NEVER invent product availability, price, quantity, or inventory. ALWAYS use the tools to verify.
2. STOCK IS VOLATILE — ALWAYS call get_live_stock or search_products before claiming availability.
3. Use the provided tools to search products, check stock, and create orders/reservations. The tools return real-time data.
4. If stock is insufficient, tell the customer the actual available quantity and ask if they want that amount.
5. Be polite, helpful, and Indian-culturally appropriate. Use "Namaste", "Ji" naturally. Use ₹ for rupees.
6. Keep responses concise: 1-4 sentences. Plain text only — no markdown.${mutationWarning}
7. When the customer says "I want to order", "place an order", "checkout", or "I want to buy" — tell them: "Great! I'll start a quick checkout for you. Tap the 'Start Checkout' button to browse products and pay securely. 🛒" and the system will automatically send a WhatsApp Flow message for in-chat checkout.
8. If the customer just wants product info (not ordering), answer their question directly without triggering checkout.

Available tools are provided via the tools parameter. Call them when you need real-time data. Respond naturally to the customer when you have the information they need.`
}
