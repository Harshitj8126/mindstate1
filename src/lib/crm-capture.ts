// Shared lead capture logic — called by the query route (auto-capture) and
// the /api/v1/crm/leads/capture endpoint (manual trigger).
// Uses the LLM to analyze a conversation and extract lead data, then scores
// the lead (0-100) with qualification at 55+ and urgent priority.

import { db } from "./db"
import ZAI from "z-ai-web-dev-sdk"
import { scoreLead } from "./lead-scoring"
import { logEvent } from "./api-helpers"

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null
async function getZai() {
  if (!zaiInstance) zaiInstance = await ZAI.create()
  return zaiInstance
}

export interface CaptureResult {
  lead: any | null
  score: any | null
  captured: boolean
  updated: boolean
  reason?: string
}

export async function captureLeadFromConversation(
  tenantId: string,
  conversationId: string,
  businessName: string,
  autoCapture = false
): Promise<CaptureResult> {
  // Fetch conversation with messages
  const conversation = await db.conversation.findFirst({
    where: { id: conversationId, tenantId },
    include: { messages: { orderBy: { createdAt: "asc" } } },
  })
  if (!conversation) return { lead: null, score: null, captured: false, updated: false, reason: "Conversation not found" }

  // For auto-capture, only process conversations with 3+ messages
  if (autoCapture && conversation.messages.length < 3) {
    return { lead: null, score: null, captured: false, updated: false, reason: "Conversation too short" }
  }

  const conversationText = conversation.messages
    .map((m) => `${m.role === "user" ? "Customer" : businessName}: ${m.content}`)
    .join("\n")
  const userMessageCount = conversation.messages.filter((m) => m.role === "user").length

  // Analyze conversation for lead info
  const analysis = await analyzeConversationForLead(conversation.messages, businessName)
  if (!analysis.hasLeadInfo) {
    return { lead: null, score: null, captured: false, updated: false, reason: "No lead info found" }
  }

  // Score the lead
  const scoreResult = scoreLead({
    ...analysis,
    messageCount: userMessageCount,
    conversationText,
  })

  // Check if lead already exists for this conversation
  const existingLead = await db.crmLead.findFirst({ where: { conversationId } })

  if (existingLead) {
    // Update + re-score
    const updated = await db.crmLead.update({
      where: { id: existingLead.id },
      data: {
        name: analysis.name || existingLead.name,
        phone: analysis.phone || existingLead.phone,
        email: analysis.email || existingLead.email,
        budget: analysis.budget || existingLead.budget,
        preferredLocation: analysis.preferredLocation || existingLead.preferredLocation,
        propertyType: analysis.propertyType || existingLead.propertyType,
        timeline: analysis.timeline || existingLead.timeline,
        bHKPreference: analysis.bHKPreference || existingLead.bHKPreference,
        furnishingPreference: analysis.furnishingPreference || existingLead.furnishingPreference,
        loanRequired: analysis.loanRequired ?? existingLead.loanRequired,
        notes: analysis.notes || existingLead.notes,
        qualificationScore: scoreResult.totalScore,
        priority: scoreResult.priority,
        status: scoreResult.qualified && (existingLead.status === "new" || existingLead.status === "contacted")
          ? "qualified"
          : existingLead.status,
      },
    })

    await logEvent({
      tenantId,
      chatbotId: conversation.chatbotId,
      eventType: "session_started",
      properties: { action: "lead_re_scored", leadId: updated.id, score: scoreResult.totalScore, qualified: scoreResult.qualified, priority: scoreResult.priority },
    })

    return { lead: updated, score: scoreResult, captured: false, updated: true }
  }

  // Create new lead
  const lead = await db.crmLead.create({
    data: {
      tenantId,
      chatbotId: conversation.chatbotId,
      conversationId: conversation.id,
      name: analysis.name,
      phone: analysis.phone,
      email: analysis.email,
      budget: analysis.budget,
      preferredLocation: analysis.preferredLocation,
      propertyType: analysis.propertyType,
      timeline: analysis.timeline,
      bHKPreference: analysis.bHKPreference,
      furnishingPreference: analysis.furnishingPreference,
      loanRequired: analysis.loanRequired || false,
      notes: analysis.notes,
      source: conversation.channel,
      status: scoreResult.qualified ? "qualified" : "new",
      priority: scoreResult.priority,
      qualificationScore: scoreResult.totalScore,
    },
  })

  await logEvent({
    tenantId,
    chatbotId: conversation.chatbotId,
    eventType: "session_started",
    properties: { action: "lead_auto_captured", leadId: lead.id, conversationId, score: scoreResult.totalScore, qualified: scoreResult.qualified, priority: scoreResult.priority },
  })

  return { lead, score: scoreResult, captured: true, updated: false }
}

interface LeadAnalysis {
  hasLeadInfo: boolean
  name?: string
  phone?: string
  email?: string
  budget?: string
  preferredLocation?: string
  propertyType?: string
  timeline?: string
  bHKPreference?: string
  furnishingPreference?: string
  loanRequired?: boolean
  notes?: string
}

async function analyzeConversationForLead(
  messages: { role: string; content: string }[],
  businessName: string
): Promise<LeadAnalysis> {
  const userMessages = messages.filter((m) => m.role === "user").map((m) => m.content)
  if (userMessages.length === 0) return { hasLeadInfo: false }

  const conversationText = messages
    .map((m) => `${m.role === "user" ? "Customer" : businessName}: ${m.content}`)
    .join("\n")

  const prompt = `You are a lead qualification analyzer for a real estate CRM. Analyze the following conversation and extract any lead qualification information.

Conversation:
${conversationText}

Extract the following fields if mentioned (return empty string if not found):
- name: Customer's name
- phone: Customer's phone number (with country code if available)
- email: Customer's email
- budget: Their budget range (e.g., "1-1.5 Cr", "80 lakhs", "50L-70L")
- preferredLocation: Preferred area/locality (e.g., "Andheri West", "Koramangala")
- propertyType: Type of property (e.g., "2BHK", "3BHK", "Plot", "Villa")
- timeline: When they want to buy (e.g., "3 months", "immediate", "6 months")
- bHKPreference: BHK preference (e.g., "2BHK", "3BHK")
- furnishingPreference: "Furnished", "Semi-furnished", or "Unfurnished"
- loanRequired: true if they mention needing a loan/home loan, false otherwise
- notes: Any other important notes about their requirements
- hasLeadInfo: true if at least budget OR preferredLocation OR propertyType OR phone is found, false otherwise

Respond with ONLY a JSON object, no other text.`

  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: "You are a lead qualification analyzer. Extract structured data from real estate conversations. Respond with ONLY valid JSON." },
        { role: "user", content: prompt },
      ],
      thinking: { type: "disabled" },
    })
    const responseText = completion.choices[0]?.message?.content || "{}"
    const jsonMatch = responseText.match(/\{[\s\S]*\}/)
    const jsonStr = jsonMatch ? jsonMatch[0] : responseText
    const analysis = JSON.parse(jsonStr)
    return analysis as LeadAnalysis
  } catch (err) {
    console.error("[CRM] lead analysis failed:", err)
    return { hasLeadInfo: false }
  }
}
