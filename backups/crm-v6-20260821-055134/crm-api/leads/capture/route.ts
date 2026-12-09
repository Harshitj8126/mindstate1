import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import ZAI from "z-ai-web-dev-sdk"
import { sha256 } from "@/lib/auth"

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null
async function getZai() {
  if (!zaiInstance) zaiInstance = await ZAI.create()
  return zaiInstance
}

// This route connects the AI chatbot to the CRM.
// After a conversation with a real estate customer, the AI analyzes the messages
// and extracts lead qualification data (name, phone, budget, location, BHK, timeline)
// to automatically populate the CRM.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "real_estate") {
    return errorResponse("CRM is only available for Real Estate businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const { conversationId } = body as { conversationId?: string }
  if (!conversationId) return errorResponse("conversationId required", 422)

  // Verify conversation belongs to tenant
  const conversation = await db.conversation.findFirst({
    where: { id: conversationId, tenantId: ctx.tenant.id },
    include: { messages: { orderBy: { createdAt: "asc" } } },
  })
  if (!conversation) return errorResponse("Conversation not found", 404)

  // Check if a lead already exists for this conversation
  const existingLead = await db.crmLead.findFirst({ where: { conversationId } })
  if (existingLead) {
    // Re-analyze to update with any new info
    const analysis = await analyzeConversationForLead(conversation.messages, ctx.tenant.name)
    if (analysis.hasLeadInfo) {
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
        },
      })
      const score = computeScore(updated)
      await db.crmLead.update({ where: { id: updated.id }, data: { qualificationScore: score } })
      return json({ lead: { ...updated, qualificationScore: score }, updated: true })
    }
    return json({ lead: existingLead, updated: false })
  }

  // Analyze the conversation for lead info
  const analysis = await analyzeConversationForLead(conversation.messages, ctx.tenant.name)
  if (!analysis.hasLeadInfo) {
    return json({ lead: null, reason: "No lead qualification info found in this conversation" })
  }

  // Create lead from the AI analysis
  const lead = await db.crmLead.create({
    data: {
      tenantId: ctx.tenant.id,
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
      status: "new",
      priority: analysis.priority || "medium",
      qualificationScore: 0,
    },
  })

  // Compute qualification score
  const score = computeScore(lead)
  await db.crmLead.update({ where: { id: lead.id }, data: { qualificationScore: score } })

  await logEvent({
    tenantId: ctx.tenant.id,
    chatbotId: conversation.chatbotId,
    eventType: "session_started",
    properties: { action: "lead_auto_captured", leadId: lead.id, conversationId },
  })

  return json({ lead: { ...lead, qualificationScore: score }, captured: true }, 201)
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
  priority?: string
}

async function analyzeConversationForLead(
  messages: { role: string; content: string }[],
  businessName: string
): Promise<LeadAnalysis> {
  // Build conversation text (only user messages matter for lead info)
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
- priority: "high" if they seem very interested/urgent and have multiple fields filled, "medium" if some interest, "low" if just browsing
- hasLeadInfo: true if at least budget OR preferredLocation OR propertyType is found, false otherwise

Respond with ONLY a JSON object, no other text. Example:
{"hasLeadInfo":true,"name":"Raj","phone":"+91 9876543210","budget":"1-1.5 Cr","preferredLocation":"Andheri West","propertyType":"2BHK","timeline":"3 months","bHKPreference":"2BHK","furnishingPreference":"Semi-furnished","loanRequired":true,"notes":"Wants covered parking and gym","priority":"high","email":""}`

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
    // Parse the JSON (handle if wrapped in markdown code block)
    const jsonMatch = responseText.match(/\{[\s\S]*\}/)
    const jsonStr = jsonMatch ? jsonMatch[0] : responseText
    const analysis = JSON.parse(jsonStr)
    return analysis as LeadAnalysis
  } catch (err) {
    console.error("[CRM] lead analysis failed:", err)
    return { hasLeadInfo: false }
  }
}

function computeScore(lead: any): number {
  const fields = [
    lead.name, lead.phone, lead.email, lead.budget, lead.preferredLocation,
    lead.propertyType, lead.timeline, lead.bHKPreference, lead.furnishingPreference,
    lead.loanRequired ? "yes" : null,
  ]
  const filled = fields.filter((f) => f !== null && f !== undefined && f !== "").length
  return Math.round((filled / fields.length) * 100)
}
