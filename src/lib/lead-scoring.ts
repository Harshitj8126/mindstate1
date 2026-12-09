// Lead scoring engine — scores leads 0-100 based on conversation analysis.
// Qualification threshold: 55+ = qualified (urgent priority)
// Uses a multi-factor scoring model adapted from real estate CRM best practices.

export interface LeadScoreBreakdown {
  totalScore: number              // 0-100
  qualified: boolean              // true if >= 55
  priority: "low" | "medium" | "high" | "urgent"
  factors: {
    contactInfo: number           // 0-20: name + phone + email
    budgetClarity: number         // 0-20: specific budget mentioned
    locationSpecificity: number  // 0-15: preferred area/city
    propertyDetails: number      // 0-15: BHK, type, furnishing
    timelineUrgency: number       // 0-10: when they want to buy
    loanReadiness: number         // 0-5: loan pre-approved/required
    engagementDepth: number      // 0-10: how many messages, follow-up questions
    intentSignals: number         // 0-5: buying-intent keywords
  }
  reasoning: string[]             // human-readable why
}

// Intent signal keywords (buying intent)
const INTENT_KEYWORDS = [
  "buy", "purchase", "book", "interested", "ready", "move", "visit", "schedule",
  "this week", "this month", "immediate", "urgent", "serious", "finalise", "finalize",
  "khareed", "kharidna", "lena", "book", "ready", "visit", "dekhna", "final",
]

export function scoreLead(data: {
  name?: string | null
  phone?: string | null
  email?: string | null
  budget?: string | null
  preferredLocation?: string | null
  propertyType?: string | null
  bHKPreference?: string | null
  furnishingPreference?: string | null
  timeline?: string | null
  loanRequired?: boolean | null
  notes?: string | null
  messageCount?: number
  conversationText?: string
}): LeadScoreBreakdown {
  const reasoning: string[] = []
  const factors = {
    contactInfo: 0,
    budgetClarity: 0,
    locationSpecificity: 0,
    propertyDetails: 0,
    timelineUrgency: 0,
    loanReadiness: 0,
    engagementDepth: 0,
    intentSignals: 0,
  }

  // 1. Contact info (0-20)
  let contactScore = 0
  if (data.name && data.name.trim().length >= 2) { contactScore += 8; reasoning.push("Name provided (+8)") }
  if (data.phone && data.phone.replace(/\D/g, "").length >= 10) { contactScore += 8; reasoning.push("Valid phone provided (+8)") }
  if (data.email && data.email.includes("@")) { contactScore += 4; reasoning.push("Email provided (+4)") }
  factors.contactInfo = Math.min(20, contactScore)

  // 2. Budget clarity (0-20)
  let budgetScore = 0
  if (data.budget) {
    const budget = data.budget.toLowerCase()
    if (/\d+\s*(cr|crore)/.test(budget) || /\d+\s*(l|lakh)/.test(budget)) {
      budgetScore = 20
      reasoning.push("Specific budget with amount (+20)")
    } else if (data.budget.trim().length > 3) {
      budgetScore = 12
      reasoning.push("Budget mentioned but not specific (+12)")
    }
  }
  factors.budgetClarity = budgetScore

  // 3. Location specificity (0-15)
  let locScore = 0
  if (data.preferredLocation) {
    const loc = data.preferredLocation.trim()
    if (loc.length > 5) {
      // Check if it's a specific area (not just a city)
      if (loc.split(/[,\s]/).filter(w => w.length > 2).length >= 2) {
        locScore = 15
        reasoning.push("Specific area/locality provided (+15)")
      } else {
        locScore = 10
        reasoning.push("General location provided (+10)")
      }
    }
  }
  factors.locationSpecificity = locScore

  // 4. Property details (0-15)
  let propScore = 0
  if (data.propertyType) { propScore += 5; reasoning.push("Property type specified (+5)") }
  if (data.bHKPreference) { propScore += 5; reasoning.push("BHK preference specified (+5)") }
  if (data.furnishingPreference) { propScore += 5; reasoning.push("Furnishing preference specified (+5)") }
  factors.propertyDetails = Math.min(15, propScore)

  // 5. Timeline urgency (0-10)
  let timeScore = 0
  if (data.timeline) {
    const t = data.timeline.toLowerCase()
    if (/immediate|urgent|this week|this month|1 month|ek month|turant/.test(t)) {
      timeScore = 10
      reasoning.push("Urgent timeline — immediate/within 1 month (+10)")
    } else if (/3 month|3 mahine|teen month/.test(t)) {
      timeScore = 7
      reasoning.push("Short timeline — 3 months (+7)")
    } else if (/6 month|6 mahine|chhe month/.test(t)) {
      timeScore = 5
      reasoning.push("Medium timeline — 6 months (+5)")
    } else if (/1 year|ek saal|saal|exploring/.test(t)) {
      timeScore = 2
      reasoning.push("Long timeline — 1 year or just exploring (+2)")
    } else {
      timeScore = 4
      reasoning.push("Timeline mentioned (+4)")
    }
  }
  factors.timelineUrgency = timeScore

  // 6. Loan readiness (0-5)
  if (data.loanRequired) {
    factors.loanReadiness = 5
    reasoning.push("Loan requirement mentioned (+5)")
  }

  // 7. Engagement depth (0-10)
  const msgCount = data.messageCount || 0
  if (msgCount >= 8) { factors.engagementDepth = 10; reasoning.push("High engagement — 8+ messages (+10)") }
  else if (msgCount >= 5) { factors.engagementDepth = 7; reasoning.push("Good engagement — 5+ messages (+7)") }
  else if (msgCount >= 3) { factors.engagementDepth = 5; reasoning.push("Moderate engagement — 3+ messages (+5)") }
  else if (msgCount >= 1) { factors.engagementDepth = 2; reasoning.push("Minimal engagement (+2)") }

  // 8. Intent signals (0-5) — scan conversation text for buying-intent keywords
  if (data.conversationText) {
    const convLower = data.conversationText.toLowerCase()
    let intentHits = 0
    for (const kw of INTENT_KEYWORDS) {
      if (convLower.includes(kw)) intentHits++
    }
    factors.intentSignals = Math.min(5, intentHits * 1)
    if (intentHits > 0) reasoning.push(`Buying intent keywords detected (${intentHits}) (+${Math.min(5, intentHits)})`)
  }

  const totalScore = Math.round(
    factors.contactInfo + factors.budgetClarity + factors.locationSpecificity +
    factors.propertyDetails + factors.timelineUrgency + factors.loanReadiness +
    factors.engagementDepth + factors.intentSignals
  )

  const qualified = totalScore >= 55
  let priority: LeadScoreBreakdown["priority"] = "low"
  if (totalScore >= 75) { priority = "urgent"; reasoning.push("Score >= 75 → URGENT priority") }
  else if (totalScore >= 55) { priority = "high"; reasoning.push("Score >= 55 → qualified, HIGH priority") }
  else if (totalScore >= 35) { priority = "medium"; reasoning.push("Score 35-54 → MEDIUM priority") }
  else { priority = "low"; reasoning.push("Score < 35 → LOW priority") }

  if (qualified) {
    reasoning.unshift("LEAD QUALIFIED — intent score " + totalScore + "/100 (threshold 55)")
  }

  return { totalScore, qualified, priority, factors, reasoning }
}
