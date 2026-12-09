// MAG (Memory-Aware GPT) — Enterprise-grade conversation memory system.
// Extracts key facts from conversations, summarizes them, and injects relevant
// memories into future conversations so the AI picks up from where the user left off.
// Works across ALL business types (restaurants, medical, real estate, etc.)

import { db } from "./db"
import { sha256 } from "./auth"
import ZAI from "z-ai-web-dev-sdk"

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null
async function getZai() {
  if (!zaiInstance) zaiInstance = await ZAI.create()
  return zaiInstance
}

// ─── Customer identity (hash for privacy) ────────────────────────────────────
export function getCustomerHash(identifier: string): string {
  return sha256(identifier)
}

// ─── Retrieve memories for a customer ────────────────────────────────────────
// Returns formatted memory text to inject into the system prompt.
export async function getCustomerMemories(
  tenantId: string,
  customerHash: string
): Promise<{ memories: any[]; summaries: any[]; memoryText: string }> {
  const [memories, summaries] = await Promise.all([
    db.userMemory.findMany({
      where: { tenantId, customerHash },
      orderBy: { updatedAt: "desc" },
      take: 50,
    }),
    db.conversationSummary.findMany({
      where: { tenantId, customerHash },
      orderBy: { createdAt: "desc" },
      take: 5,  // last 5 conversation summaries
    }),
  ])

  let memoryText = ""
  if (memories.length > 0 || summaries.length > 0) {
    memoryText = "\n\n=== CUSTOMER MEMORY (from previous conversations) ===\n"
    memoryText += "This is a RETURNING customer. Use the following memory to personalize your response and reference previous interactions.\n\n"

    if (memories.length > 0) {
      memoryText += "Known facts about this customer:\n"
      for (const m of memories) {
        memoryText += `- ${m.factKey.replace(/_/g, " ")}: ${m.factValue}\n`
      }
    }

    if (summaries.length > 0) {
      memoryText += "\nPrevious conversation summaries:\n"
      for (const s of summaries) {
        memoryText += `- ${s.summary}\n`
        if (s.actionItems) {
          try {
            const items = JSON.parse(s.actionItems)
            if (items.length > 0) {
              memoryText += `  (Follow-up: ${items.join(", ")})\n`
            }
          } catch {}
        }
      }
    }
    memoryText += "\nIMPORTANT: Reference these memories naturally. If the customer mentioned their name or preferences before, use them. If they asked about a product before, ask if they're still interested. Don't repeat what was already discussed unless the customer brings it up again. NOTE: The preferred_language from memory is NOT binding — always respond in the language/script the customer uses in their CURRENT message, even if different from their stored preference.\n"
  }

  return { memories, summaries, memoryText }
}

// ─── Extract facts from a conversation using LLM ────────────────────────────
// After each conversation (or periodically), analyze the messages and extract
// key facts to store in long-term memory.
//
// Task 54 / G-11: After extracting conversation-derived facts, also upsert these
// customer-intelligence facts pulled from the Customer model so the AI has full
// context on the returning customer's value + risk profile:
//   • lifetime_value   (Customer.lifetimeValue, ₹)
//   • churn_risk       (Customer.churnRiskScore, 0-100)
//   • segment          (Customer.segment, e.g. "vip" / "at_risk" / "new")
//   • total_orders     (Customer.totalOrders, count)
// These are passed in via the optional `customerId` param. When `customerId`
// is provided, the function looks up the Customer row and upserts the four
// facts (factType:"intelligence") AFTER the conversation-derived facts.
export async function extractAndStoreMemories(
  tenantId: string,
  chatbotId: string,
  conversationId: string,
  customerHash: string,
  messages: { role: string; content: string }[],
  customerId?: string
): Promise<{ extracted: number; facts: any[] }> {
  if (messages.length < 3) {
    // Even if conversation is too short, still update intelligence facts if customerId provided
    if (customerId) {
      const intel = await upsertIntelligenceFacts(tenantId, chatbotId, conversationId, customerHash, customerId)
      if (intel > 0) return { extracted: intel, facts: [] }
    }
    return { extracted: 0, facts: [] }
  }

  const conversationText = messages
    .map((m) => `${m.role === "user" ? "Customer" : "AI"}: ${m.content}`)
    .join("\n")

  const prompt = `You are a memory extraction system for an AI assistant. Analyze this conversation and extract key facts about the customer that would be useful for future interactions.

Conversation:
${conversationText}

Extract facts in these categories:
- identity: Customer's name, phone, email, location
- preference: Language preference, communication style, product preferences, dietary restrictions, furnishing preference
- requirement: Budget, property type, timeline, specific needs, allergies, medical conditions
- history: Past purchases, previous inquiries, service history
- context: Current situation, reason for contact, urgency
- note: Any other important persistent information

For each fact, provide:
- factType: one of identity|preference|requirement|history|context|note
- factKey: a snake_case key (e.g. "preferred_language", "budget", "name", "phone", "allergies")
- factValue: the value (e.g. "Hindi", "1.5 Cr", "Raj Kumar")
- confidence: 0.0-1.0 (how certain you are)

Only extract facts that are EXPLICITLY mentioned or strongly implied. Don't guess.

Respond with ONLY a JSON array. Example:
[{"factType":"identity","factKey":"name","factValue":"Raj Kumar","confidence":1.0},{"factType":"preference","factKey":"preferred_language","factValue":"Hindi","confidence":0.9},{"factType":"requirement","factKey":"budget","factValue":"1-1.5 Cr","confidence":1.0}]

If no facts can be extracted, return an empty array: []`

  let stored = 0
  let facts: any[] = []

  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: "You are a memory extraction system. Extract structured facts from conversations. Respond with ONLY a JSON array." },
        { role: "user", content: prompt },
      ],
      thinking: { type: "disabled" },
    })
    const responseText = completion.choices[0]?.message?.content || "[]"
    const jsonMatch = responseText.match(/\[[\s\S]*\]/)
    const jsonStr = jsonMatch ? jsonMatch[0] : "[]"
    facts = JSON.parse(jsonStr) as any[]

    if (Array.isArray(facts) && facts.length > 0) {
      // Upsert each fact into UserMemory (unique on tenantId + customerHash + factKey)
      for (const fact of facts) {
        if (!fact.factKey || !fact.factValue) continue
        try {
          await db.userMemory.upsert({
            where: {
              tenantId_customerHash_factKey: {
                tenantId,
                customerHash,
                factKey: fact.factKey,
              },
            },
            create: {
              tenantId,
              chatbotId,
              customerHash,
              factType: fact.factType || "note",
              factKey: fact.factKey,
              factValue: String(fact.factValue),
              confidence: fact.confidence || 1.0,
              source: "ai",
              conversationId,
            },
            update: {
              factValue: String(fact.factValue),
              factType: fact.factType || "note",
              confidence: fact.confidence || 1.0,
              conversationId,
              chatbotId,
            },
          })
          stored++
        } catch (e) {
          // Skip duplicate or invalid facts
        }
      }
    }
  } catch (err) {
    console.error("[MAG] fact extraction failed:", err)
    // Don't return yet — still attempt the intelligence facts upsert below.
  }

  // ─── G-11: also upsert intelligence facts from the Customer table ────────
  if (customerId) {
    const intelStored = await upsertIntelligenceFacts(tenantId, chatbotId, conversationId, customerHash, customerId)
    stored += intelStored
  }

  return { extracted: stored, facts }
}

// Helper — upserts the 4 customer-intelligence facts (lifetime_value, churn_risk,
// segment, total_orders) into UserMemory so the chatbot knows the returning
// customer's value + churn risk profile. Called from extractAndStoreMemories()
// after the LLM fact extraction. Source is marked as "system" (not "ai") so
// downstream consumers can distinguish structured-vs-derived facts.
async function upsertIntelligenceFacts(
  tenantId: string,
  chatbotId: string,
  conversationId: string,
  customerHash: string,
  customerId: string
): Promise<number> {
  try {
    const customer = await db.customer.findUnique({
      where: { id: customerId },
      select: {
        lifetimeValue: true,
        churnRiskScore: true,
        segment: true,
        totalOrders: true,
      },
    })
    if (!customer) return 0

    const intelFacts: Array<{ factKey: string; factValue: string }> = [
      { factKey: "lifetime_value", factValue: `₹${customer.lifetimeValue.toFixed(0)}` },
      { factKey: "churn_risk", factValue: `${customer.churnRiskScore.toFixed(0)}/100` },
      { factKey: "segment", factValue: customer.segment },
      { factKey: "total_orders", factValue: String(customer.totalOrders) },
    ]

    let count = 0
    for (const f of intelFacts) {
      try {
        await db.userMemory.upsert({
          where: {
            tenantId_customerHash_factKey: {
              tenantId,
              customerHash,
              factKey: f.factKey,
            },
          },
          create: {
            tenantId,
            chatbotId,
            customerHash,
            factType: "intelligence",
            factKey: f.factKey,
            factValue: f.factValue,
            confidence: 1.0,
            source: "system",
            conversationId,
          },
          update: {
            factValue: f.factValue,
            factType: "intelligence",
            confidence: 1.0,
            conversationId,
            chatbotId,
          },
        })
        count++
      } catch {
        // skip
      }
    }
    return count
  } catch (err) {
    console.error("[MAG] intelligence facts upsert failed:", err)
    return 0
  }
}

// ─── Summarize a conversation ────────────────────────────────────────────────
// Creates a compact summary of a conversation for future context.
export async function summarizeConversation(
  tenantId: string,
  conversationId: string,
  chatbotId: string,
  customerHash: string,
  messages: { role: string; content: string }[]
): Promise<{ summary: string | null }> {
  if (messages.length < 4) return { summary: null }

  const conversationText = messages
    .map((m) => `${m.role === "user" ? "Customer" : "AI"}: ${m.content}`)
    .join("\n")

  const prompt = `You are a conversation summarizer for an AI assistant's memory system. Summarize this conversation concisely for future reference.

Conversation:
${conversationText}

Provide a JSON object with:
- summary: 1-2 sentences summarizing what was discussed (e.g. "Customer asked about 2BHK properties in Andheri under 1.5Cr. AI recommended 3 options and customer was interested in Lokhandwala property.")
- keyTopics: JSON array of main topics (e.g. ["property_search", "2BHK", "Andheri", "budget_1.5Cr"])
- customerIntent: one of browsing|serious_buyer|support|complaint|information|other
- outcome: one of answered|escalated|booked_visit|no_resolution|callback_requested|other
- actionItems: JSON array of follow-up actions (e.g. ["send_2bhk_details", "schedule_site_visit"])
- sentimentScore: -1.0 to 1.0 (negative to positive)

Respond with ONLY a JSON object.`

  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: "You are a conversation summarizer. Respond with ONLY a JSON object." },
        { role: "user", content: prompt },
      ],
      thinking: { type: "disabled" },
    })
    const responseText = completion.choices[0]?.message?.content || "{}"
    const jsonMatch = responseText.match(/\{[\s\S]*\}/)
    const jsonStr = jsonMatch ? jsonMatch[0] : "{}"
    const result = JSON.parse(jsonStr)

    if (!result.summary) return { summary: null }

    // Upsert summary
    await db.conversationSummary.upsert({
      where: { conversationId },
      create: {
        tenantId,
        conversationId,
        chatbotId,
        customerHash,
        summary: result.summary,
        keyTopics: JSON.stringify(result.keyTopics || []),
        customerIntent: result.customerIntent || null,
        outcome: result.outcome || null,
        actionItems: result.actionItems ? JSON.stringify(result.actionItems) : null,
        sentimentScore: result.sentimentScore ?? null,
        messageCount: messages.length,
      },
      update: {
        summary: result.summary,
        keyTopics: JSON.stringify(result.keyTopics || []),
        customerIntent: result.customerIntent || null,
        outcome: result.outcome || null,
        actionItems: result.actionItems ? JSON.stringify(result.actionItems) : null,
        sentimentScore: result.sentimentScore ?? null,
        messageCount: messages.length,
      },
    })

    return { summary: result.summary }
  } catch (err) {
    console.error("[MAG] summarization failed:", err)
    return { summary: null }
  }
}

// ─── Full MAG processing pipeline (called after each conversation) ──────────
// Task 54 / G-11: accepts optional `customerId`. When provided, also upserts
// the 4 intelligence facts (lifetime_value, churn_risk, segment, total_orders)
// from the Customer row so future conversations have richer context.
export async function processConversationMemory(
  tenantId: string,
  conversationId: string,
  chatbotId: string,
  customerIdentifier: string,
  messages: { role: string; content: string }[],
  customerId?: string
): Promise<{ factsExtracted: number; summary: string | null }> {
  const customerHash = getCustomerHash(customerIdentifier)

  const [factResult, summaryResult] = await Promise.all([
    extractAndStoreMemories(tenantId, chatbotId, conversationId, customerHash, messages, customerId),
    summarizeConversation(tenantId, conversationId, chatbotId, customerHash, messages),
  ])

  return {
    factsExtracted: factResult.extracted,
    summary: summaryResult.summary,
  }
}

// ─── Get memory context for a live conversation ─────────────────────────────
// Called before the LLM generates a response. Returns memories to inject.
export async function getMemoryContext(
  tenantId: string,
  customerIdentifier: string
): Promise<string> {
  const customerHash = getCustomerHash(customerIdentifier)
  const { memoryText } = await getCustomerMemories(tenantId, customerHash)
  return memoryText
}
